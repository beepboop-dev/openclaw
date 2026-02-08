import { Type } from "@sinclair/typebox";

// IMPORTANT: OpenAI function tool schemas must have a top-level `type: "object"`.
export const BrowserUseCloudToolSchema = Type.Object({
  task: Type.String({
    description: "High-level instruction for the browser-use cloud task runner.",
  }),
  session_id: Type.Optional(
    Type.String({
      description:
        "Optional session id to continue an existing browser-use cloud session (if supported).",
    }),
  ),
  timeout_minutes: Type.Optional(
    Type.Number({
      description: "Overall timeout (minutes) for the cloud task. Default 5. Max 15.",
      default: 5,
      maximum: 15,
    }),
  ),
});
