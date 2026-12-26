"use client";

import { useMemo, useRef, useState } from "react";
import { captureTime } from "../lib/capture-time";
import { focusScore } from "../lib/focus";
import type { Eyes, Subject } from "../lib/guard";
import { motionAnisotropy } from "../lib/motion";
import { listLabels } from "../lib/names";
import { perceptualHash } from "../lib/phash";
import { pickScene, sceneCandidates, type SceneScore } from "../lib/scene-pick";
import { groupScenes } from "../lib/scenes";
import { loadFaceModels, scoreFaces } from "./faces";
import { filesFromDrop, isPhoto, PHOTO_ACCEPT, photoPath, sortPhotos } from "./files";
import { canvasPixels, decodeFile, modelDataUrl, previewObjectUrl, scoreCanvas } from "./image";

type Shot = {
  id: string;
  file: File;
  name: string;
  takenAt: number | null;
};

type Scored = SceneScore & {
  shot: Shot;
  phash: string;
};

type PickView = {
  id: string;
  name: string;
  focus: number;
  previewUrl: string;
  eyes: Eyes;
  subject: Subject;
  reason: string;
};

type SeriesView = {
  id: string;
  index: number;
  frameCount: number;
  summary: string;
  notice: string;
  picks: PickView[];
  rest: { name: string; reason: string; eyes: Eyes; subject: Subject }[];
  hiddenRest: number;
};

const EYE_LABEL: Record<Eyes, string> = {
  open: "глаза открыты",
  closed: "глаза закрыты",
  uncertain: "глаза не разобрались",
  no_face: "лица нет",
};

const REST_LIMIT = 8;

export default function Studio() {
  const [phase, setPhase] = useState<"empty" | "scanning" | "ready" | "running" | "stopped" | "done">("empty");
  const [shotCount, setShotCount] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [seriesTotal, setSeriesTotal] = useState(0);
  const [scanDone, setScanDone] = useState(0);
  const [scanTotal, setScanTotal] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [results, setResults] = useState<SeriesView[]>([]);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const [copied, setCopied] = useState(false);
  const [facesReady, setFacesReady] = useState<boolean | null>(null);
  const shotsRef = useRef<Shot[]>([]);
  const scoresRef = useRef<(Scored | null)[]>([]);
  const scoredRef = useRef(0);
  const planRef = useRef<number[][]>([]);
  const resumeRef = useRef(0);
  const runId = useRef(0);
  const runLock = useRef(false);
  const stopRef = useRef(false);
  const urlsRef = useRef<string[]>([]);
  const rebuildRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const [modelReady, setModelReady] = useState<boolean | null>(null);

  const picks = results.reduce((sum, series) => sum + series.picks.length, 0);
  const pickLabels = useMemo(() => {
    const kept = results.flatMap((series) => series.picks);
    const labels = listLabels(kept.map((pick) => pick.name));
    return new Map(kept.map((pick, index) => [pick.id, labels[index] ?? fileStem(pick.name)]));
  }, [results]);
  const pickedList = [...pickLabels.values()].join(" ");
  const busy = phase === "scanning" || phase === "running";

  async function ingest(incoming: File[]) {
    if (busy) return;
    const photos = sortPhotos(incoming.filter(isPhoto));
    const skippedCount = incoming.length - photos.length;
    if (photos.length === 0) {
      setError("В папке нет кадров, которые можно открыть. RAW и HEIC это окно пока не берёт.");
      setSkipped(skippedCount);
      return;
    }
    release();
    setError("");
    setSkipped(skippedCount);
    setResults([]);
    setCopied(false);
    setPhase("scanning");
    setScanDone(0);
    setScanTotal(photos.length);
    stopRef.current = false;

    const shots = await mapLimit(photos, 8, readShot, (done) => setScanDone(done));
    if (stopRef.current) {
      setPhase("empty");
      return;
    }
    shotsRef.current = shots;
    scoresRef.current = shots.map(() => null);
    scoredRef.current = 0;
    planRef.current = [];
    resumeRef.current = 0;
    setShotCount(shots.length);
    setSeriesTotal(0);
    setCursor(0);
    setPhase("ready");
  }

  async function selectAll() {
    if (runLock.current || shotsRef.current.length === 0) return;
    const id = runId.current + 1;
    runId.current = id;
    runLock.current = true;
    setPhase("running");
    setError("");
    stopRef.current = false;
    try {
      const models = await loadFaceModels();
      if (runId.current !== id) return;
      setFacesReady(models);
      const modelOn = await modelConfigured();
      if (runId.current !== id) return;
      setModelReady(modelOn);
      if (models) {
        let rescored = false;
        for (let index = 0; index < scoredRef.current; index += 1) {
          if (runId.current !== id) return;
          if (stopRef.current) {
            setPhase("stopped");
            return;
          }
          const previous = scoresRef.current[index];
          const shot = shotsRef.current[index];
          if (previous && !previous.scored && shot) {
            const next = await scoreShot(shot, true);
            if (next) {
              scoresRef.current[index] = next;
              rescored = true;
            }
          }
          if (index % 4 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (rescored) rebuildRef.current = true;
        if (rebuildRef.current && resumeRef.current > 0) {
          for (const url of urlsRef.current) URL.revokeObjectURL(url);
          urlsRef.current = [];
          resumeRef.current = 0;
          setResults([]);
          rebuildRef.current = false;
        }
      }

      for (let index = scoredRef.current; index < shotsRef.current.length; index += 1) {
        if (runId.current !== id) return;
        if (stopRef.current) {
          setPhase("stopped");
          return;
        }
        setCursor(index + 1);
        const shot = shotsRef.current[index];
        scoresRef.current[index] = shot ? await scoreShot(shot, models) : null;
        scoredRef.current = index + 1;
        if (index % 4 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      }

      if (planRef.current.length === 0) {
        const frames = shotsRef.current.map((shot, index) => ({
          index,
          takenAt: shot.takenAt,
          phash: scoresRef.current[index]?.phash ?? null,
          name: shot.name,
        }));
        planRef.current = groupScenes(frames);
        setSeriesTotal(planRef.current.length);
      }

      for (let index = resumeRef.current; index < planRef.current.length; index += 1) {
        if (runId.current !== id) return;
        if (stopRef.current) {
          setPhase("stopped");
          return;
        }
        const members = (planRef.current[index] ?? [])
          .map((shotIndex) => scoresRef.current[shotIndex])
          .filter((frame): frame is Scored => Boolean(frame));
        if (members.length === 0) {
          resumeRef.current = index + 1;
          continue;
        }
        const ranked = pickScene(members);
        const shortlist = sceneCandidates(members);
        let chosenIndex = shortlist.indexes[0] ?? ranked.picks[0] ?? 0;
        let summary = "Один кадр из сцены.";
        let notice = members.some((frame) => !frame.scored)
          ? "Модель глаз не загрузилась. Выбраны резкие кадры, глаза не проверены."
          : "";
        if (shortlist.indexes.length > 1 && modelOn) {
          const judged = await askBest(
            shortlist.indexes.map((frameIndex) => members[frameIndex]).filter((frame): frame is Scored => Boolean(frame)),
            members.every((frame) => frame.scored),
            abortRef,
            stopRef,
          );
          if (runId.current !== id) return;
          if (stopRef.current) {
            setPhase("stopped");
            return;
          }
          if (judged == null) {
            chosenIndex = sharpestIndex(members, shortlist.indexes);
            notice = [notice, "Модель не ответила. Оставлен самый резкий кадр из прошедших отбор."]
              .filter(Boolean)
              .join(" ");
          } else {
            chosenIndex = shortlist.indexes[judged.index] ?? chosenIndex;
            summary = judged.replaced ?? "Модель выбрала лучший кадр серии.";
          }
        } else if (shortlist.indexes.length > 1) {
          chosenIndex = sharpestIndex(members, shortlist.indexes);
          notice = [notice, "Модель сейчас недоступна. Оставлен самый резкий кадр из прошедших отбор."]
            .filter(Boolean)
            .join(" ");
        }
        const chosen = new Set([chosenIndex]);
        const view: SeriesView = {
          id: crypto.randomUUID(),
          index,
          frameCount: members.length,
          summary,
          notice,
          picks: [],
          rest: [],
          hiddenRest: 0,
        };
        for (let frameIndex = 0; frameIndex < members.length; frameIndex += 1) {
          const frame = members[frameIndex];
          const note = ranked.notes[frameIndex];
          if (!frame || !note) continue;
          if (chosen.has(frameIndex)) {
            const previewUrl = (await previewFor(frame.shot)) ?? "";
            if (previewUrl) urlsRef.current.push(previewUrl);
            view.picks.push({
              id: frame.shot.id,
              name: frame.shot.name,
              focus: frame.focus,
              previewUrl,
              eyes: note.eyes,
              subject: note.subject,
              reason: note.reason,
            });
          } else if (view.rest.length < REST_LIMIT) {
            view.rest.push({
              name: frame.shot.name,
              reason: note.reason,
              eyes: note.eyes,
              subject: note.subject,
            });
          } else {
            view.hiddenRest += 1;
          }
        }
        setResults((current) => [...current, view]);
        resumeRef.current = index + 1;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (runId.current === id) {
        if (!stopRef.current && resumeRef.current >= planRef.current.length && urlsRef.current.length === 0) {
          setError("Ни один кадр не открылся. Проверьте, что файлы — JPEG, PNG, WebP, AVIF, GIF или BMP.");
        }
        setPhase(stopRef.current ? "stopped" : "done");
      }
    } finally {
      runLock.current = false;
    }
  }

  function release() {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current = [];
    shotsRef.current = [];
    scoresRef.current = [];
    scoredRef.current = 0;
    planRef.current = [];
    resumeRef.current = 0;
    rebuildRef.current = false;
  }

  function reset() {
    runId.current += 1;
    stopRef.current = true;
    release();
    setResults([]);
    setShotCount(0);
    setSeriesTotal(0);
    setSkipped(0);
    setCopied(false);
    setError("");
    setFacesReady(null);
    setPhase("empty");
  }

  return (
    <main className="app">
      <header className="top">
        <div>
          <h1 className="mark">Кадр</h1>
          <p className="lede">
            Вся съёмка целиком. Сцены собираются по времени и похожести кадров. Сначала остаются резкие кадры с открытыми
            глазами главных героев и без смаза. Затем модель выбирает в серии один лучший кадр. Итог — имена файлов через
            пробел.
          </p>
        </div>
        <p className="status">
          {facesReady === false
            ? "Модель глаз не загрузилась"
            : modelReady === false
              ? "Модель выбора недоступна"
              : "Сначала техника, потом модель"}
          <br />
          {facesReady === false
            ? modelReady === false
              ? "Глаза на этом заходе не проверяются. Лучший кадр серии выбирается по резкости."
              : "Глаза локально не проверяются. В модель уходят уменьшенные копии кадров, и она сама смотрит глаза."
            : modelReady === false
              ? "Резкость, глаза и смаз считаются на месте. Лучший кадр серии сейчас выбирается по резкости."
              : "Резкость, глаза и смаз считаются в браузере. В модель уходят только уменьшенные копии кадров, прошедших отбор."}
        </p>
      </header>

      <section className="sheet">
        {error ? <p className="error">{error}</p> : null}
        {phase === "empty" || phase === "scanning" ? (
          <div
            className={over ? "drop over" : "drop"}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              void filesFromDrop(event.dataTransfer).then((files) => ingest(files));
            }}
          >
            <div>
              <h2>{phase === "scanning" ? `Читаю время съёмки ${scanDone} из ${scanTotal}` : "Бросьте папку съёмки"}</h2>
              <p>
                JPEG, PNG, WebP, AVIF, GIF и BMP. Сцена держится, пока кадры сняты рядом по времени и похожи друг на
                друга. Без даты съёмки кадры всё равно собираются в сцены по похожести.
              </p>
              {phase === "scanning" ? (
                <div className="meter" aria-hidden="true">
                  <span style={{ width: `${scanTotal ? (scanDone / scanTotal) * 100 : 0}%` }} />
                </div>
              ) : (
                <div className="actions" style={{ justifyContent: "center", marginTop: 16 }}>
                  <label className="primary">
                    Папка
                    <input
                      className="file"
                      type="file"
                      multiple
                      webkitdirectory=""
                      aria-label="Выбрать папку съёмки"
                      onChange={(event) => {
                        if (event.target.files) void ingest([...event.target.files]);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  <label className="ghost">
                    Файлы
                    <input
                      className="file"
                      type="file"
                      accept={PHOTO_ACCEPT}
                      multiple
                      aria-label="Выбрать кадры"
                      onChange={(event) => {
                        if (event.target.files) void ingest([...event.target.files]);
                        event.target.value = "";
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="toolbar">
              <div>
                <p>
                  {ru(shotCount, "кадр", "кадра", "кадров")}
                  {seriesTotal ? ` · ${ru(seriesTotal, "сцена", "сцены", "сцен")}` : ""}
                  {picks ? ` · отобрано ${picks.toLocaleString("ru-RU")}` : ""}
                  {skipped ? ` · пропущено ${ru(skipped, "файл", "файла", "файлов")}` : ""}
                </p>
                {phase === "running" ? (
                  <p className="meta">
                    {planRef.current.length === 0
                      ? `Смотрю кадр ${cursor.toLocaleString("ru-RU")} из ${shotCount.toLocaleString("ru-RU")}.`
                      : `Сцена ${(resumeRef.current + 1).toLocaleString("ru-RU")} из ${seriesTotal.toLocaleString("ru-RU")}.`}{" "}
                    Вкладку лучше не закрывать.
                  </p>
                ) : null}
                {phase === "running" || phase === "done" || phase === "stopped" ? (
                  <div className="meter" aria-hidden="true">
                    <span
                      style={{
                        width: `${
                          planRef.current.length === 0
                            ? shotCount
                              ? (cursor / shotCount) * 100
                              : 0
                            : seriesTotal
                              ? (results.length / seriesTotal) * 100
                              : 0
                        }%`,
                      }}
                    />
                  </div>
                ) : (
                  <p className="meta">Каждый кадр оценивается на месте. Нажмите один раз — дальше программа идёт сама.</p>
                )}
              </div>
              <div className="actions">
                {phase === "running" ? (
                  <button
                    className="ghost"
                    type="button"
                    onClick={() => {
                      stopRef.current = true;
                      abortRef.current?.abort();
                    }}
                  >
                    Остановить
                  </button>
                ) : phase === "done" ? null : (
                  <button className="primary" type="button" onClick={() => void selectAll()}>
                    {phase === "stopped" ? "Продолжить" : "Отобрать всю съёмку"}
                  </button>
                )}
                <button className="ghost" type="button" disabled={phase === "running"} onClick={reset}>
                  Другая съёмка
                </button>
              </div>
            </div>
            {phase === "done" && pickedList ? (
              <div className="picked-list">
                <div className="picked-head">
                  <p>Итог отбора</p>
                  <button
                    className="ghost"
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(pickedList).then(() => {
                        setCopied(true);
                      });
                    }}
                  >
                    {copied ? "Скопировано" : "Скопировать"}
                  </button>
                </div>
                <textarea readOnly value={pickedList} aria-label="Имена отобранных файлов через пробел, без расширения" />
              </div>
            ) : null}
            {results.map((series) => (
              <SeriesBlock key={series.id} series={series} total={seriesTotal} labels={pickLabels} />
            ))}
          </>
        )}
      </section>
    </main>
  );
}

function SeriesBlock({
  series,
  total,
  labels,
}: {
  series: SeriesView;
  total: number;
  labels: Map<string, string>;
}) {
  const closedPick = series.picks.some((pick) => pick.eyes === "closed");
  const smearedPick = series.picks.some((pick) => pick.subject === "smeared" || pick.subject === "soft");
  return (
    <article className="series">
      <h2>{total > 1 ? `Сцена ${series.index + 1}` : "Сцена"}</h2>
      <p className="summary">{series.summary}</p>
      {series.notice ? <p className="notice">{series.notice}</p> : null}
      {closedPick ? <p className="notice">На отобранном кадре глаза закрыты: открытого дубля в сцене нет.</p> : null}
      {smearedPick ? <p className="notice">На отобранном кадре герой смазан или не в фокусе: чистого дубля нет.</p> : null}
      <p className="meta">{series.frameCount} кадров</p>
      <div className="picks">
        {series.picks.map((pick) => (
          <figure key={pick.id} className="card keep">
            <div className="mat">
              {pick.previewUrl ? (
                <img src={pick.previewUrl} alt={labels.get(pick.id) ?? fileStem(pick.name)} decoding="async" />
              ) : null}
            </div>
            <figcaption className="body">
              <h3>{labels.get(pick.id) ?? fileStem(pick.name)}</h3>
              <p className="reason">{pick.reason}</p>
              <span className={`eyes ${pick.eyes}`}>{EYE_LABEL[pick.eyes]}</span>
              {pick.subject === "smeared" || pick.subject === "soft" ? (
                <span className="eyes closed">{pick.subject === "smeared" ? "смаз от выдержки" : "герой не в фокусе"}</span>
              ) : null}
            </figcaption>
          </figure>
        ))}
      </div>
      {series.rest.length > 0 ? (
        <ul className="rest-names">
          {series.rest.map((frame, index) => (
            <li key={`${frame.name}-${index}`}>
              {fileStem(frame.name)} — {EYE_LABEL[frame.eyes]}
              {frame.subject === "smeared" ? ", смаз от выдержки" : frame.subject === "soft" ? ", не в фокусе" : ""}.{" "}
              {frame.reason}
            </li>
          ))}
          {series.hiddenRest > 0 ? <li>И ещё {series.hiddenRest} кадров в этой сцене.</li> : null}
        </ul>
      ) : null}
    </article>
  );
}

async function readShot(file: File): Promise<Shot> {
  return {
    id: crypto.randomUUID(),
    file,
    name: photoPath(file),
    takenAt: await captureTime(file),
  };
}

async function scoreShot(shot: Shot, models: boolean): Promise<Scored | null> {
  try {
    const bitmap = await decodeFile(shot.file);
    try {
      const canvas = scoreCanvas(bitmap);
      const pixels = canvasPixels(canvas);
      const faces = models ? scoreFaces(canvas) : { eyesOpen: null, faces: 0, detected: 0, box: null };
      return {
        shot,
        phash: perceptualHash(pixels.width, pixels.height, pixels.data),
        focus: focusScore(pixels.width, pixels.height, pixels.data),
        eyesOpen: faces.eyesOpen,
        faces: faces.faces,
        detected: faces.detected,
        aniso: motionAnisotropy(pixels.width, pixels.height, pixels.data),
        scored: models,
      };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

async function modelConfigured(): Promise<boolean> {
  try {
    const response = await fetch("/api/select", { cache: "no-store" });
    if (!response.ok) return false;
    const body = (await response.json()) as { configured?: unknown };
    return body.configured === true;
  } catch {
    return false;
  }
}

async function askBest(
  frames: Scored[],
  eyesChecked: boolean,
  abortRef: { current: AbortController | null },
  stopRef: { current: boolean },
): Promise<{ index: number; replaced: string | null } | null> {
  const payload: { sharpness: number; image: string }[] = [];
  for (const frame of frames) {
    if (stopRef.current) return null;
    const image = await modelPreview(frame.shot);
    if (!image) return null;
    payload.push({ sharpness: frame.focus, image });
  }
  if (stopRef.current) return null;
  const abort = new AbortController();
  abortRef.current = abort;
  if (stopRef.current) {
    abort.abort();
    abortRef.current = null;
    return null;
  }
  try {
    const response = await fetch("/api/select", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ frames: payload, eyesChecked }),
      signal: abort.signal,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { picks?: unknown; requested?: unknown; frames?: unknown };
    const requested = body.requested;
    if (typeof requested !== "number" || !Number.isInteger(requested) || requested < 0 || requested >= frames.length) {
      return null;
    }
    const label = frameLabel(body.frames, requested);
    const corrected = Array.isArray(body.picks) ? body.picks[0] : null;
    const canReplace =
      typeof corrected === "number" &&
      Number.isInteger(corrected) &&
      corrected >= 0 &&
      corrected < frames.length &&
      corrected !== requested;
    if (canReplace && label?.eyes === "closed") {
      return { index: corrected, replaced: "Кадр модели заменён: на нём закрыты глаза." };
    }
    if (canReplace && (label?.subject === "smeared" || label?.subject === "soft")) {
      return {
        index: corrected,
        replaced:
          label.subject === "smeared"
            ? "Кадр модели заменён: на нём смаз от выдержки."
            : "Кадр модели заменён: герой не в фокусе.",
      };
    }
    return { index: requested, replaced: null };
  } catch {
    return null;
  } finally {
    if (abortRef.current === abort) abortRef.current = null;
  }
}

function frameLabel(
  frames: unknown,
  index: number,
): { eyes: string; subject: string } | null {
  if (!Array.isArray(frames)) return null;
  for (const item of frames) {
    if (!item || typeof item !== "object") continue;
    const frame = item as { index?: unknown; eyes?: unknown; subject?: unknown };
    if (frame.index !== index) continue;
    if (typeof frame.eyes !== "string" || typeof frame.subject !== "string") return null;
    return { eyes: frame.eyes, subject: frame.subject };
  }
  return null;
}

function sharpestIndex(members: Scored[], indexes: number[]): number {
  let best = indexes[0] ?? 0;
  for (const index of indexes) {
    const frame = members[index];
    const current = members[best];
    if (frame && current && (frame.focus > current.focus || (frame.focus === current.focus && index < best))) best = index;
  }
  return best;
}

async function modelPreview(shot: Shot): Promise<string | null> {
  try {
    const bitmap = await decodeFile(shot.file);
    try {
      const url = await modelDataUrl(bitmap);
      return url || null;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

async function previewFor(shot: Shot): Promise<string | null> {
  try {
    const bitmap = await decodeFile(shot.file);
    try {
      return await previewObjectUrl(bitmap);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

function fileStem(name: string): string {
  const base = name.split(/[/\\]/).filter(Boolean).pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function ru(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word =
    mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many;
  return `${count.toLocaleString("ru-RU")} ${word}`;
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
  onDone: (done: number) => void,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  let done = 0;
  async function run() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
      done += 1;
      if (done % 40 === 0 || done === items.length) onDone(done);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return results;
}
