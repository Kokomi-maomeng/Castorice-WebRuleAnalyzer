# Quick start

On Windows x64, extract the full ZIP to a writable folder and start `Castorice-WebRuleAnalyzer.exe`. Windows needs the Edge WebView2 Runtime. Linux x64 and macOS Apple Silicon packages include `start.sh`. The Docker x64 package contains a Compose service. Use `docker compose up -d --build` from its extracted folder and follow the [deployment guide](https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer/blob/main/deploy/README.md) for access credentials.

1. Install Chrome, Edge or Chromium on the machine running the capture service. Open Settings to choose English and save. The app version appears at the bottom.
2. Enter a site that you have permission to inspect. Confirm the starting address. Start with Quick. Deep follows links. Interactive opens a separate window on the service host.
3. Inspect requests and domains. Review failed requests before relying on the result. Open the export preview and choose a format. Click the selected **Clash / Mihomo YAML** option again to edit the policy group. **Domains TXT** writes one hostname per line. Click it again and select **Registrable domains only** to remove subdomains and merge duplicates.
4. To add rules, download the desired library, select a category and review the merged entries. A checked source in the library filters the list. The export dialog has its own category selection.
5. Save the content and source notes. Preview edits apply to that export. Temporary library drafts do not change installed rules.

In the Windows and Linux desktop apps, open **Settings → Data and logs** to see the folders used by the current instance. Click a row to open its folder or use the copy button to copy the full path. If the file manager cannot start, the app tries to copy the path and shows a notification. When moving a portable installation, exit first and move the whole folder.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The panel opens but capture fails | Firefox and Safari can display the panel. Capture requires a Chromium browser on the server. Run `./castorice --doctor --data-dir ./doctor-data` as the service user on Linux or macOS. |
| Interactive is unavailable | Run `--doctor --doctor-visible` in a real graphical session. Check display permissions. Forwarded X11 detection uses `/usr/bin/xdpyinfo`. Headless services can use Quick and Deep. |
| Settings or history are missing | Check the current data directory or volume. Stop the old process and back up `data/` and `exports/` before an upgrade. Do not share a writable database between services. |
| A library is unavailable | Check the service host's access to GitHub. Re-download a cache marked for repair. A failed sync keeps a valid previous snapshot. |
| Data looks incomplete | A capture records observed traffic. Requests outside the session may be absent. After a scan, use the logs tab to browse older pages or export all retained entries. |

The service contacts the target and resources loaded by the browser. Optional diagnostics may use external DNS. Manual rule updates contact GitHub. Request URLs in history can include private data. Keep data, exports, tokens and screenshots private.

For development, use Node 24 and Go 1.26.12. Run `npm --prefix frontend ci`, `npm --prefix frontend run build`, then `go -C backend test ./...` and `npm --prefix frontend test`. Go embeds the frontend. Avoid concurrent builds. [API reference](ARCHITECTURE.md)
