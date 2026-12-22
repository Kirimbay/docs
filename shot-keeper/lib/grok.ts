import { normalizeSelection, type Selection } from "./guard";

export const GROK_MODEL = "grok-4.7";
const GROK_URL = "https://api.grok.com/v1/responses";

export type GrokOutcome = {
  selection: Selection;
  usage: { input: number; output: number } | null;
};

type FrameInput = {
  sharpness: number;
  image: string;
};

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    picks: {
      type: "array",
      items: { type: "integer" },
      minItems: 1,
      maxItems: 2,
    },
    frames: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          eyes: { type: "string", enum: ["open", "closed", "uncertain", "no_face"] },
          subject: { type: "string", enum: ["sharp", "soft", "smeared", "uncertain"] },
          same_as: { type: ["integer", "null"] },
          reason: { type: "string" },
        },
        required: ["index", "eyes", "subject", "same_as", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "picks", "frames"],
  additionalProperties: false,
} as const;

export async function selectWithGrok(frames: FrameInput[], apiKey: string): Promise<GrokOutcome> {
  const content: Array<Record<string, unknown>> = [
    {
      type: "input_text",
      text: [
        "Ниже одна мини-серия, кадры сняты подряд. Индекс в подписи — номер кадра с нуля. Нужен только отбор.",
        "Главные герои — все люди на переднем плане, чьи глаза на этом превью можно разобрать. Их часто несколько: пара, взрослый с ребёнком, первый ряд. Одно крупное лицо не отменяет остальных. Человек вдалеке, спина и лицо, где глаза не разобрать, — не главный герой. Если таких людей нет, герой кадра — животное или предмет, ради которого кадр снят.",
        "Одно значение eyes на весь кадр. open — у каждого главного героя, чьи глаза видны, веки открыты и видна радужка: прищур от улыбки и взгляд в сторону тоже open. closed — хотя бы у одного главного героя веки сомкнулись или он снят в моргании, в том числе не у самого крупного лица. Видимый полуморг — это closed, а не uncertain. uncertain — глаза героя не видны из-за поворота или тени, и смыкания век нет. no_face — человека в кадре нет.",
        "subject смотри на герое, не на фоне и не на числе. sharp — лицо и корпус героя резкие; мягкий фон, боке и отдельная смазанная кисть при резком лице остаются sharp. soft — герой не в фокусе, без полос и двойного контура. smeared — смаз от выдержки: у лица или корпуса виден сдвиг, полосы или двойной контур, потому что камера или герой двигались во время выдержки. Фон при этом может быть резким. uncertain — по превью не разобрать.",
        "Число в подписи посчитано по всему кадру вместе с фоном. Большое число не спасает смазанного или мягкого героя. Малое число не бракует резкое лицо.",
        "same_as — индекс более раннего кадра этой просьбы, если поза и выражение героев те же, даже когда один чуть резче. Новый жест, поворот головы или другое выражение — null.",
        "picks — от лучшего к запасному. Два индекса только если оба sharp и оба open (если людей нет — оба no_face и sharp) и это разные моменты. Иначе один. Если моргнул каждый кадр или смазан каждый герой, первым поставь один наименее плохой: раньше тот, где глаза открыты, даже если герой смазан; среди открытых — sharp, потом soft, потом smeared; если открытых нет — sharp, где веки сомкнуты меньше всего.",
        "Причина — одна короткая фраза по-русски, только про глаза героев, смаз героя или тот же момент.",
      ].join("\n"),
    },
  ];

  frames.forEach((frame, index) => {
    content.push({
      type: "input_text",
      text: `Кадр ${index}. Число по всему кадру, вместе с фоном: ${frame.sharpness.toFixed(1)}.`,
    });
    content.push({
      type: "input_image",
      image_url: frame.image,
      detail: "high",
    });
  });

  const response = await fetch(GROK_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: GROK_MODEL,
      store: false,
      temperature: 0.2,
      max_output_tokens: 8000,
      reasoning: { effort: "low" },
      text: {
        format: {
          type: "json_schema",
          name: "series_pick",
          schema: SCHEMA,
        },
      },
      input: [
        {
          role: "system",
          content:
            "Ты отбираешь кадры для фотографа. Сравниваешь только присланные кадры одной серии и не додумываешь то, чего на них нет.",
        },
        { role: "user", content },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });

  if (response.status === 429) throw new Error("rate");
  if (!response.ok) {
    console.error("grok status", response.status);
    throw new Error("upstream");
  }

  const payload = (await response.json()) as {
    status?: string;
    output_text?: string;
    output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      prompt_tokens?: number;
      completion_tokens?: number;
    };
  };

  if (payload.status && payload.status !== "completed") {
    console.error("grok incomplete", payload.status);
    throw new Error("upstream");
  }

  const text = readOutputText(payload);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("upstream");
  }

  const selection = normalizeSelection(
    parsed,
    frames.length,
    frames.map((frame) => frame.sharpness),
  );
  const input = payload.usage?.input_tokens ?? payload.usage?.prompt_tokens;
  const output = payload.usage?.output_tokens ?? payload.usage?.completion_tokens;
  const usage =
    typeof input === "number" && typeof output === "number" ? { input, output } : null;

  return { selection, usage };
}

function readOutputText(payload: {
  output_text?: string;
  output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
}): string {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) return payload.output_text;
  const parts: string[] = [];
  for (const item of payload.output ?? []) {
    for (const block of item.content ?? []) {
      if (block.type === "output_text" && typeof block.text === "string") parts.push(block.text);
    }
  }
  return parts.join("");
}
