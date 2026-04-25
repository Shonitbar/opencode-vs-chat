export interface EditorContext {
  filePath: string | null;
  selection: string | null;
  workspaceRoot: string | null;
  gitBranch: string | null;
}

export type ExtMessage =
  | { type: "part"; partID: string; text: string }
  | { type: "userEcho"; text: string; context: EditorContext | null }
  | { type: "done" }
  | { type: "error"; message: string }
  | { type: "session"; id: string }
  | { type: "connected"; status: boolean }
  | { type: "branch"; branch: string | null }
  | { type: "reset" };

export type WebviewMessage =
  | { type: "send"; text: string }
  | { type: "newSession" }
  | { type: "ready" };
