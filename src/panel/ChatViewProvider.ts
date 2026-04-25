import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { buildPromptWithContext, collectContext } from "../context/collector";
import type { OpencodeClient } from "../server/client";
import type { ExtMessage, WebviewMessage } from "../server/types";

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "opencode-chat.chatView";

  private view?: vscode.WebviewView;
  private ready = false;
  private pendingMessages: ExtMessage[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly opencode: OpencodeClient,
  ) {
    opencode.onPart((partID, text) => {
      this.post({ type: "part", partID, text });
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "webview")],
    };
    view.webview.html = this.renderHtml(view.webview);
    view.webview.onDidReceiveMessage((msg: WebviewMessage) => {
      void this.handleMessage(msg);
    });
    view.onDidDispose(() => {
      this.view = undefined;
      this.ready = false;
    });
  }

  post(message: ExtMessage): void {
    if (!this.view) return;
    if (!this.ready) {
      this.pendingMessages.push(message);
      return;
    }
    void this.view.webview.postMessage(message);
  }

  reveal(): void {
    this.view?.show?.(true);
  }

  /** Called by the newSession command — resets the chat and creates a new session. */
  async newSession(): Promise<void> {
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceRoot) {
      vscode.window.showWarningMessage("Open a folder to start an opencode session.");
      return;
    }
    try {
      const id = await this.opencode.newSession(workspaceRoot);
      this.post({ type: "reset" });
      this.post({ type: "session", id });
    } catch (err) {
      this.post({ type: "error", message: formatError(err) });
    }
  }

  /** Inject the current editor selection into the chat input. */
  async sendSelection(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      vscode.window.showInformationMessage("No selection to send.");
      return;
    }
    this.reveal();
    const text = editor.document.getText(editor.selection);
    await this.runPrompt(text);
  }

  private async handleMessage(msg: WebviewMessage): Promise<void> {
    if (msg.type === "ready") {
      this.ready = true;
      const queued = this.pendingMessages;
      this.pendingMessages = [];
      for (const m of queued) this.post(m);
      this.post({ type: "connected", status: this.opencode.isConnected });
      this.post({ type: "branch", branch: collectContext().gitBranch });
      return;
    }
    if (msg.type === "newSession") {
      await this.newSession();
      return;
    }
    if (msg.type === "send") {
      await this.runPrompt(msg.text);
    }
  }

  private async runPrompt(userText: string): Promise<void> {
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceRoot) {
      this.post({ type: "error", message: "Open a folder to start an opencode session." });
      return;
    }
    if (!this.opencode.isConnected) {
      this.post({
        type: "error",
        message: "opencode server not running. Start it with `opencode serve`.",
      });
      return;
    }

    const ctx = collectContext();
    this.post({ type: "userEcho", text: userText, context: ctx });

    try {
      const sessionId = await this.opencode.getOrCreateSession(workspaceRoot);
      this.post({ type: "session", id: sessionId });
      const fullPrompt = buildPromptWithContext(userText, ctx);
      await this.opencode.prompt(sessionId, fullPrompt);
      this.post({ type: "done" });
    } catch (err) {
      this.post({ type: "error", message: formatError(err) });
      this.post({ type: "done" });
    }
  }

  private renderHtml(webview: vscode.Webview): string {
    const webviewRoot = vscode.Uri.joinPath(this.extensionUri, "dist", "webview");
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewRoot, "main.js"));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewRoot, "styles.css"));
    const nonce = makeNonce();
    const htmlTemplate = fs.readFileSync(
      path.join(this.extensionUri.fsPath, "dist", "webview", "index.html"),
      "utf8",
    );
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
    ].join("; ");
    return htmlTemplate
      .replace(/{{cspSource}}/g, webview.cspSource)
      .replace(/{{csp}}/g, csp)
      .replace(/{{nonce}}/g, nonce)
      .replace(/{{scriptUri}}/g, scriptUri.toString())
      .replace(/{{styleUri}}/g, styleUri.toString());
  }
}

function makeNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}
