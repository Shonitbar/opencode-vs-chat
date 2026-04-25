import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { EditorContext } from "../server/types";

export function collectContext(): EditorContext {
  const editor = vscode.window.activeTextEditor;
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;

  let filePath: string | null = null;
  let selection: string | null = null;
  if (editor) {
    filePath = editor.document.uri.fsPath;
    if (!editor.selection.isEmpty) {
      selection = editor.document.getText(editor.selection);
    }
  }

  return {
    filePath,
    selection,
    workspaceRoot,
    gitBranch: readGitBranch(workspaceRoot),
  };
}

export function readGitBranch(workspaceRoot: string | null): string | null {
  if (!workspaceRoot) return null;
  try {
    const headPath = path.join(workspaceRoot, ".git", "HEAD");
    const contents = fs.readFileSync(headPath, "utf8").trim();
    if (contents.startsWith("ref: ")) {
      const ref = contents.slice(5).trim();
      const prefix = "refs/heads/";
      return ref.startsWith(prefix) ? ref.slice(prefix.length) : ref;
    }
    return contents.slice(0, 7);
  } catch {
    return null;
  }
}

/**
 * Builds the prompt sent to opencode, prefixing editor context as a block the
 * model can read, followed by the user's message. Returns just the user text
 * when there is no context to inject.
 */
export function buildPromptWithContext(userText: string, ctx: EditorContext): string {
  const lines: string[] = [];
  if (ctx.filePath) lines.push(`File: ${ctx.filePath}`);
  if (ctx.gitBranch) lines.push(`Branch: ${ctx.gitBranch}`);
  if (ctx.selection) {
    lines.push("Selection:");
    lines.push("```");
    lines.push(ctx.selection);
    lines.push("```");
  }

  if (lines.length === 0) return userText;

  return [`[Context]`, ...lines, "", "[User message]", userText].join("\n");
}
