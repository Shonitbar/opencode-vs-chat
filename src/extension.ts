import * as vscode from "vscode";
import { ChatViewProvider } from "./panel/ChatViewProvider";
import { OpencodeClient } from "./server/client";
import { readGitBranch } from "./context/collector";

export function activate(context: vscode.ExtensionContext): void {
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.name = "opencode";
  statusBar.text = "$(circle-outline) opencode";
  statusBar.tooltip = "opencode server not running. Start it with `opencode serve`.";
  statusBar.command = "opencode-chat.focusView";
  statusBar.show();
  context.subscriptions.push(statusBar);

  const baseUrl =
    vscode.workspace.getConfiguration("opencodeChat").get<string>("serverUrl") ??
    "http://localhost:4096";

  let sawInitialDisconnectMessage = false;

  const client = new OpencodeClient({
    baseUrl,
    onConnectionChange: (connected) => {
      if (connected) {
        statusBar.text = "$(circle-filled) opencode";
        statusBar.tooltip = `Connected to ${baseUrl}`;
        statusBar.color = new vscode.ThemeColor("testing.iconPassed");
      } else {
        statusBar.text = "$(circle-outline) opencode";
        statusBar.tooltip = "opencode server not running. Start it with `opencode serve`.";
        statusBar.color = undefined;
        if (!sawInitialDisconnectMessage) {
          sawInitialDisconnectMessage = true;
          void vscode.window.showInformationMessage(
            "opencode server not running. Start it with `opencode serve`.",
          );
        }
      }
      provider.post({ type: "connected", status: connected });
    },
  });

  const provider = new ChatViewProvider(context.extensionUri, client);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("opencode-chat.newSession", () => provider.newSession()),
    vscode.commands.registerCommand("opencode-chat.sendSelection", () => provider.sendSelection()),
    vscode.commands.registerCommand("opencode-chat.focusView", () =>
      vscode.commands.executeCommand("opencode-chat.chatView.focus"),
    ),
  );

  const branchWatcher = watchGitBranch(() => {
    provider.post({
      type: "branch",
      branch: readGitBranch(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null),
    });
  });
  if (branchWatcher) context.subscriptions.push(branchWatcher);

  context.subscriptions.push(new vscode.Disposable(() => client.dispose()));

  client.start();
}

export function deactivate(): void {
  // No-op — disposables handle cleanup.
}

function watchGitBranch(onChange: () => void): vscode.Disposable | null {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root) return null;
  const pattern = new vscode.RelativePattern(root, ".git/HEAD");
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  watcher.onDidChange(onChange);
  watcher.onDidCreate(onChange);
  watcher.onDidDelete(onChange);
  return watcher;
}
