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
          reason: { type: "string" },
        },
        required: ["index", "eyes", "reason"],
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
        "Ниже одна мини-серия, кадры сняты подряд. Индекс в подписи — это номер кадра с нуля.",
        "Главный герой — самое крупное лицо. Если лиц нет, выбирай по резкости, свету и моменту.",
        "Кадр с закрытыми или моргнувшими глазами главного героя не оставляй, если рядом есть кадр с открытыми глазами.",
        "При прочих равных бери более резкое лицо и более живое выражение.",
        "Оставь один кадр, если второй заметно хуже. Оставь два, только если оба сильные и не дублируют друг друга.",
        "Причина — одна короткая фраза по-русски, только про то, что видно.",
        "Число резкости посчитано отдельно: больше значит резче, это подсказка.",
      ].join("\n"),
    },
  ];

  frames.forEach((frame, index) => {
    content.push({
      type: "input_text",
      text: `Кадр ${index}. Резкость ${frame.sharpness.toFixed(1)}.`,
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
