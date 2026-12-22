"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { captureTime } from "../lib/capture-time";
import type { Eyes, Subject } from "../lib/guard";
import { chunkSeries, groupSeries } from "../lib/group";
import { localPicks } from "../lib/local-rank";
import { listLabels } from "../lib/names";
import { filesFromDrop, isPhoto, PHOTO_ACCEPT, photoPath, sortPhotos } from "./files";
import { decodeFile, measureSharpness, modelDataUrl, previewObjectUrl } from "./image";

type Shot = {
  id: string;
  file: File;
  name: string;
  takenAt: number | null;
};

type Prepared = {
  shot: Shot;
  sharpness: number;
  modelImage: string;
  previewUrl: string;
};

type PickView = {
  id: string;
  name: string;
  sharpness: number;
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
  mode: "grok" | "local";
  usage: { input: number; output: number } | null;
  picks: PickView[];
  rest: { name: string; reason: string; eyes: Eyes; subject: Subject }[];
};

const EYE_LABEL: Record<Eyes, string> = {
  open: "глаза открыты",
  closed: "глаза закрыты",
  uncertain: "глаза не проверены",
  no_face: "лица нет",
};

export default function Studio() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [keyChecked, setKeyChecked] = useState(false);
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
  const shotsRef = useRef<Shot[]>([]);
  const planRef = useRef<number[][]>([]);
  const resumeRef = useRef(0);
  const runId = useRef(0);
  const runLock = useRef(false);
  const stopRef = useRef(false);
  const urlsRef = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/select")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { configured?: boolean } | null) => {
        if (!cancelled && data && typeof data.configured === "boolean") setConfigured(data.configured);
      })
      .catch(() => {
        // A failed status check is not proof the key is missing. The first series still asks Grok.
      })
      .finally(() => {
        if (!cancelled) setKeyChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
    const plan = chunkSeries(groupSeries(shots.map((shot, index) => ({ index, takenAt: shot.takenAt }))));
    planRef.current = plan;
    resumeRef.current = 0;
    setShotCount(shots.length);
    setSeriesTotal(plan.length);
    setCursor(0);
    setPhase("ready");
  }

  async function selectAll() {
    if (runLock.current || planRef.current.length === 0) return;
    const id = runId.current + 1;
    runId.current = id;
    runLock.current = true;
    setPhase("running");
    setError("");
    stopRef.current = false;
    let grokOff = configured === false;
    try {
    for (let index = resumeRef.current; index < planRef.current.length; index += 1) {
      if (runId.current !== id) return;
      if (stopRef.current) {
        setPhase("stopped");
        return;
      }
      setCursor(index + 1);
      const members = planRef.current[index]
        .map((shotIndex) => shotsRef.current[shotIndex])
        .filter((shot): shot is Shot => Boolean(shot));
      const prepared: Prepared[] = [];
      for (const shot of members) {
        const frame = await prepareShot(shot, !grokOff);
        if (frame) prepared.push(frame);
      }
      if (prepared.length === 0) {
        resumeRef.current = index + 1;
        continue;
      }
      const ranked = await rankSeries(prepared, grokOff ? false : configured);
      if (runId.current !== id) {
        releasePrepared(prepared);
        return;
      }
      if (ranked.halt === "no_key") grokOff = true;
      if (ranked.halt === "quota" || ranked.halt === "busy") {
        releasePrepared(prepared);
        setError(
          ranked.halt === "quota"
            ? "Лимит серий за сутки. Эта серия не засчитана: «Продолжить» отправит её в Grok ещё раз."
            : "Grok сейчас не принимает запросы. Эта серия не засчитана: «Продолжить» отправит её ещё раз.",
        );
        setPhase("stopped");
        return;
      }
      const chosen = new Set(ranked.picks);
      const view: SeriesView = {
        id: crypto.randomUUID(),
        index,
        frameCount: prepared.length,
        summary: ranked.summary,
        notice: ranked.notice,
        mode: ranked.mode,
        usage: ranked.usage,
        picks: [],
        rest: [],
      };
      prepared.forEach((frame, frameIndex) => {
        const note = ranked.notes[frameIndex];
        if (chosen.has(frameIndex)) {
          urlsRef.current.push(frame.previewUrl);
          view.picks.push({
            id: frame.shot.id,
            name: frame.shot.name,
            sharpness: frame.sharpness,
            previewUrl: frame.previewUrl,
            eyes: note.eyes,
            subject: note.subject,
            reason: note.reason,
          });
        } else {
          URL.revokeObjectURL(frame.previewUrl);
          view.rest.push({
            name: frame.shot.name,
            reason: note.reason,
            eyes: note.eyes,
            subject: note.subject,
          });
        }
      });
      setResults((current) => [...current, view]);
      resumeRef.current = index + 1;
      if (runId.current !== id) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (runId.current === id) setPhase(stopRef.current ? "stopped" : "done");
    } finally {
      runLock.current = false;
    }
  }

  function release() {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current = [];
    shotsRef.current = [];
    planRef.current = [];
    resumeRef.current = 0;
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
    setPhase("empty");
  }

  return (
    <main className="app">
      <header className="top">
        <div>
          <h1 className="mark">Кадр</h1>
          <p className="lede">
            Вся съёмка целиком. Из каждой серии остаются один или два кадра: резкие, с открытыми
            глазами главных героев и без смаза от выдержки. Итог — имена файлов через пробел.
          </p>
        </div>
        <p className="status">
          {!keyChecked
            ? "Проверяю ключ Grok"
            : configured === true
              ? "Модель grok-4.7 подключена"
              : configured === false
                ? "Ключ Grok ещё не задан: отбор только по резкости"
                : "Ключ Grok не удалось проверить"}
          <br />
          {!keyChecked
            ? "Отбор начнётся, когда проверка ключа закончится."
            : configured === true
              ? "Файлы не правятся. В модель уходит только уменьшенное превью."
              : configured === false
                ? "Пока ключа нет, глаза и смаз не проверяются. Кадры не уходят из браузера."
                : "Отбор всё равно попробует Grok. Если ключа нет, дальше кадры останутся в браузере."}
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
                JPEG, PNG, WebP, AVIF, GIF и BMP. Пауза больше 4 секунд начинает новую серию. Серия длиннее 15 кадров режется сама,
                вам её делить не нужно.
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
                  {ru(shotCount, "кадр", "кадра", "кадров")} · {ru(seriesTotal, "серия", "серии", "серий")}
                  {picks ? ` · отобрано ${picks.toLocaleString("ru-RU")}` : ""}
                  {skipped ? ` · пропущено ${ru(skipped, "файл", "файла", "файлов")}` : ""}
                </p>
                {phase === "running" ? (
                  <p className="meta">
                    Серия {cursor.toLocaleString("ru-RU")} из {seriesTotal.toLocaleString("ru-RU")}. Вкладку лучше не закрывать.
                  </p>
                ) : null}
                {phase === "running" || phase === "done" || phase === "stopped" ? (
                  <div className="meter" aria-hidden="true">
                    <span style={{ width: `${seriesTotal ? (cursor / seriesTotal) * 100 : 0}%` }} />
                  </div>
                ) : (
                  <p className="meta">Каждая серия уходит в Grok отдельно. Нажмите один раз — дальше программа идёт сама.</p>
                )}
              </div>
              <div className="actions">
                {phase === "running" ? (
                  <button className="ghost" type="button" onClick={() => (stopRef.current = true)}>
                    Остановить
                  </button>
                ) : phase === "done" ? null : (
                  <button className="primary" type="button" disabled={!keyChecked} onClick={() => void selectAll()}>
                    {phase === "stopped"
                      ? "Продолжить"
                      : configured === false
                        ? "Отобрать всю съёмку по резкости"
                        : "Отобрать всю съёмку"}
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
      <h2>{total > 1 ? `Серия ${series.index + 1}` : "Серия"}</h2>
      <p className="summary">{series.summary}</p>
      {series.notice ? <p className="notice">{series.notice}</p> : null}
      {closedPick ? <p className="notice">На отобранном кадре глаза закрыты: открытого дубля в серии нет.</p> : null}
      {smearedPick ? <p className="notice">На отобранном кадре герой смазан или не в фокусе: чистого дубля нет.</p> : null}
      <p className="meta">
        {series.frameCount} кадров · {series.mode === "grok" ? "Grok 4.7" : "Локальная оценка, без Grok"}
        {series.usage ? ` · вход ${series.usage.input} · выход ${series.usage.output}` : ""}
      </p>
      <div className="picks">
        {series.picks.map((pick) => (
          <figure key={pick.id} className="card keep">
            <div className="mat">
              <img src={pick.previewUrl} alt={labels.get(pick.id) ?? fileStem(pick.name)} decoding="async" />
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

async function prepareShot(shot: Shot, withModel: boolean): Promise<Prepared | null> {
  try {
    const bitmap = await decodeFile(shot.file);
    try {
      const sharpness = measureSharpness(bitmap);
      const modelImage = withModel ? await modelDataUrl(bitmap) : "";
      return {
        shot,
        sharpness,
        modelImage,
        previewUrl: await previewObjectUrl(bitmap),
      };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

type Ranked = {
  mode: "grok" | "local";
  summary: string;
  notice: string;
  notes: { eyes: Eyes; subject: Subject; reason: string }[];
  picks: number[];
  usage: { input: number; output: number } | null;
  halt: "quota" | "busy" | "no_key" | null;
};

async function rankSeries(members: Prepared[], configured: boolean | null): Promise<Ranked> {
  const local = localRank(members);
  if (configured === false) return local;
  if (members.some((frame) => frame.modelImage === "")) {
    return { ...local, notice: "Превью не собралось. Выбраны самые резкие кадры, глаза и смаз не проверены." };
  }
  try {
    const response = await fetch("/api/select", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        frames: members.map((frame) => ({ sharpness: frame.sharpness, image: frame.modelImage })),
      }),
    });
    const data = (await response.json().catch(() => null)) as {
      error?: string;
      mode?: string;
      summary?: string;
      picks?: number[];
      adjusted?: boolean;
      usage?: { input: number; output: number } | null;
      notice?: string;
      frames?: Array<{ index: number; eyes: Eyes; subject?: Subject; reason: string }>;
    } | null;
    if (data?.error === "no_key") return { ...local, halt: "no_key" };
    if (data?.error === "quota") return { ...local, halt: "quota" };
    if (data?.error === "busy" || response.status === 429) return { ...local, halt: "busy" };
    if (!response.ok || !data || data.mode !== "grok" || !data.frames || !data.picks) {
      return { ...local, notice: noticeFor(data?.error, response.status) };
    }
    const notes = members.map((_, index) => {
      const found = data.frames?.find((frame) => frame.index === index);
      return found
        ? { eyes: found.eyes, subject: found.subject ?? "uncertain", reason: found.reason }
        : { eyes: "uncertain" as const, subject: "uncertain" as const, reason: "Этот кадр модель не подписала" };
    });
    return {
      mode: "grok",
      summary: data.summary || local.summary,
      notice: data.notice ?? "",
      notes,
      picks: data.picks.slice(0, 2),
      usage: data.usage ?? null,
      halt: null,
    };
  } catch {
    return { ...local, notice: "Нет связи с сервером. Выбраны самые резкие кадры, глаза и смаз не проверены." };
  }
}

function localRank(members: Prepared[]): Ranked {
  const picks = localPicks(members.map((frame) => frame.sharpness));
  const chosen = new Set(picks);
  return {
    mode: "local",
    summary: picks.length > 1 ? "Два самых резких кадра в серии." : "Самый резкий кадр в серии.",
    notice: "Без Grok глаза и смаз не проверяются.",
    notes: members.map((_, index) => ({
      eyes: "uncertain" as const,
      subject: "uncertain" as const,
      reason: chosen.has(index) ? "Выше резкость, чем у соседних кадров." : "Мягче отобранных.",
    })),
    picks,
    usage: null,
    halt: null,
  };
}

function noticeFor(error: string | undefined, status: number): string {
  if (status === 401) return "Вход не подтвердился. Этот заход посчитан по резкости, глаза и смаз не проверены.";
  if (error === "upstream" || status === 502) return "Grok не ответил. Выбраны самые резкие кадры, глаза и смаз не проверены.";
  return "Grok не ответил. Выбраны самые резкие кадры, глаза и смаз не проверены.";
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

function releasePrepared(frames: Prepared[]) {
  for (const frame of frames) URL.revokeObjectURL(frame.previewUrl);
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
