import { createOpencodeClient } from "@opencode-ai/sdk";
import * as vscode from "vscode";

type Client = ReturnType<typeof createOpencodeClient>;
type PartListener = (partID: string, text: string) => void;

export interface OpencodeClientOptions {
  baseUrl: string;
  onConnectionChange: (connected: boolean) => void;
}

export class OpencodeClient {
  private client: Client;
  private connected = false;
  private retryHandle: NodeJS.Timeout | null = null;
  private sessionId: string | null = null;
  private workspaceKey: string | null = null;
  private subscribeAbort: AbortController | null = null;
  private partListeners = new Set<PartListener>();
  private streamingActive = false;
  private sawInitialMessage = false;

  constructor(private opts: OpencodeClientOptions) {
    this.client = createOpencodeClient({ baseUrl: opts.baseUrl });
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get currentSessionId(): string | null {
    return this.sessionId;
  }

  onPart(listener: PartListener): vscode.Disposable {
    this.partListeners.add(listener);
    return new vscode.Disposable(() => this.partListeners.delete(listener));
  }

  start(): void {
    void this.probeAndConnect();
  }

  dispose(): void {
    if (this.retryHandle) {
      clearTimeout(this.retryHandle);
      this.retryHandle = null;
    }
    this.subscribeAbort?.abort();
    this.subscribeAbort = null;
    this.partListeners.clear();
  }

  async getOrCreateSession(workspaceRoot: string): Promise<string> {
    if (this.sessionId && this.workspaceKey === workspaceRoot) {
      return this.sessionId;
    }
    const title = `vscode: ${workspaceRoot}`;
    try {
      const list = await this.client.session.list();
      const sessions: any[] = (list as any).data ?? (Array.isArray(list) ? list : []);
      const existing = sessions.find((s: any) => s?.title === title);
      if (existing?.id) {
        this.sessionId = existing.id;
        this.workspaceKey = workspaceRoot;
        return existing.id;
      }
    } catch {
      // fall through to create
    }
    return this.createSession(workspaceRoot, title);
  }

  async newSession(workspaceRoot: string): Promise<string> {
    const title = `vscode: ${workspaceRoot}`;
    return this.createSession(workspaceRoot, title);
  }

  async prompt(sessionId: string, text: string): Promise<void> {
    this.streamingActive = true;
    try {
      await this.client.session.prompt({
        path: { id: sessionId },
        body: { parts: [{ type: "text", text }] } as any,
      });
    } finally {
      this.streamingActive = false;
    }
  }

  private async createSession(workspaceRoot: string, title: string): Promise<string> {
    const created = await this.client.session.create({
      body: { title },
      query: { directory: workspaceRoot },
    } as any);
    const session = (created as any).data ?? created;
    if (!session?.id) throw new Error("opencode server did not return a session id");
    this.sessionId = session.id;
    this.workspaceKey = workspaceRoot;
    return session.id;
  }

  private async probeAndConnect(): Promise<void> {
    try {
      await this.client.session.list();
      this.setConnected(true);
      void this.runEventLoop();
    } catch {
      this.setConnected(false);
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (this.retryHandle) return;
    this.retryHandle = setTimeout(() => {
      this.retryHandle = null;
      void this.probeAndConnect();
    }, 5000);
  }

  private setConnected(value: boolean): void {
    if (this.connected === value) return;
    this.connected = value;
    if (!this.sawInitialMessage && !value) {
      this.sawInitialMessage = true;
    }
    this.opts.onConnectionChange(value);
  }

  private async runEventLoop(): Promise<void> {
    this.subscribeAbort?.abort();
    const abort = new AbortController();
    this.subscribeAbort = abort;
    try {
      const events = await this.client.event.subscribe({ signal: abort.signal } as any);
      const stream: AsyncIterable<any> = (events as any).stream ?? (events as any).data ?? events;
      for await (const event of stream) {
        if (abort.signal.aborted) break;
        this.handleEvent(event);
      }
    } catch {
      if (!abort.signal.aborted) {
        this.setConnected(false);
        this.scheduleRetry();
      }
    }
  }

  private handleEvent(event: any): void {
    if (!event || typeof event !== "object") return;
    if (event.type !== "message.part.updated") return;
    if (!this.streamingActive) return;
    const part = event.properties?.part;
    if (!part || part.type !== "text") return;
    if (!this.sessionId || part.sessionID !== this.sessionId) return;
    if (part.synthetic || part.ignored) return;
    const text = typeof part.text === "string" ? part.text : "";
    for (const listener of this.partListeners) {
      listener(part.id, text);
    }
  }
}
