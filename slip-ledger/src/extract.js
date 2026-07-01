import Anthropic from "@anthropic-ai/sdk";

const TOOL = {
  name: "extract_slip",
  description:
    "Record structured transaction data extracted from a bank or e-wallet payment slip screenshot.",
  input_schema: {
    type: "object",
    properties: {
      date_raw: {
        type: "string",
        description: "Date/time exactly as printed on the slip.",
      },
      date_iso: {
        type: "string",
        description:
          "Best-effort YYYY-MM-DD. If the slip uses Thai Buddhist Era (e.g. 2569), convert by subtracting 543.",
      },
      transaction_type: {
        type: "string",
        enum: ["payment", "topup", "transfer", "bill", "other"],
      },
      amount: { type: "number" },
      fee: { type: "number" },
      currency: { type: "string" },
      reference_id: { type: "string" },
      counterparty: {
        type: "string",
        description: "Merchant, shop, or recipient name.",
      },
      account_or_phone: { type: "string" },
      bank_or_app: { type: "string" },
      notes: { type: "string" },
    },
    required: ["date_raw", "transaction_type", "amount"],
  },
};

const PROMPT =
  "This image is a bank or e-wallet payment slip (Thai or English, any bank/app). " +
  "Read every field carefully, including small print, and call the extract_slip tool " +
  "with the data. If a field is genuinely absent, omit it or use 0 for numeric fee. " +
  "Do not guess amounts.";

let client;
function getClient() {
  if (!client) {
    client = new Anthropic(); // resolves ANTHROPIC_API_KEY from env
  }
  return client;
}

/**
 * Calls the Messages API with the slip image and a forced tool_choice, so the
 * response is always the structured extract_slip input, never free text.
 * Throws if the model doesn't return a usable tool_use block.
 */
export async function extractSlip(imageBuffer, { model }) {
  const anthropic = getClient();
  const base64 = imageBuffer.toString("base64");

  const response = await anthropic.messages.create({
    model,
    max_tokens: 1024,
    tools: [TOOL],
    tool_choice: { type: "tool", name: "extract_slip" },
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: "image/jpeg", data: base64 },
          },
          { type: "text", text: PROMPT },
        ],
      },
    ],
  });

  const toolUse = response.content.find(
    (block) => block.type === "tool_use" && block.name === "extract_slip",
  );
  if (!toolUse || !toolUse.input || typeof toolUse.input !== "object") {
    throw new Error("Model did not return a usable extract_slip tool call");
  }

  return toolUse.input;
}
