import Cocoa

final class Host: NSObject, NSApplicationDelegate {
    private let chinese = Locale.preferredLanguages.first?.hasPrefix("zh") == true
    private var item: NSStatusItem!
    private var server: Process?
    private var address: URL?
    private var exiting = false
    private let testMode = CommandLine.arguments.contains("--smoke-test")

    func applicationDidFinishLaunching(_ note: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "LAN Room"
        let menu = NSMenu()
        let show = menu.addItem(withTitle: chinese ? "開啟聊天室" : "Open room",
                                action: #selector(openRoom), keyEquivalent: "o")
        show.target = self
        menu.addItem(.separator())
        let quit = menu.addItem(withTitle: chinese ? "結束房間並退出…" : "End room and quit…",
                                action: #selector(quitRoom), keyEquivalent: "q")
        quit.target = self
        item.menu = menu
        start(port: 8788)
    }

    func start(port: Int) {
        let resources = Bundle.main.resourceURL!
        let task = Process()
        let output = Pipe()
        task.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/RoomServer")
        task.arguments = [resources.appendingPathComponent("server.mjs").path]
        task.environment = ["HOST": "0.0.0.0", "PORT": String(port),
                            "TMPDIR": NSTemporaryDirectory(), "PATH": "/usr/bin:/bin"]
        task.currentDirectoryURL = resources
        task.standardInput = FileHandle.nullDevice
        task.standardOutput = output
        task.standardError = FileHandle.standardError
        task.terminationHandler = { completed in
            DispatchQueue.main.async {
                if self.exiting { return }
                if completed.terminationStatus == 0 {
                    NSApp.terminate(nil)
                } else if port == 8788 && self.address == nil {
                    self.start(port: 0)
                } else {
                    self.fail()
                }
            }
        }
        server = task
        do { try task.run() } catch { fail(); return }
        DispatchQueue.global().async {
            var line = Data()
            while true {
                let data = output.fileHandleForReading.availableData
                if data.isEmpty { break }
                line.append(data)
                guard let end = line.firstIndex(of: 10) else { continue }
                let first = String(decoding: line[..<end], as: UTF8.self)
                guard first.hasPrefix("LAN ROOM   "),
                      let url = URL(string: String(first.dropFirst("LAN ROOM   ".count))),
                      url.scheme == "http", url.host == "127.0.0.1", url.path == "/room",
                      url.port != nil else { break }
                DispatchQueue.main.async {
                    guard self.server === task else { return }
                    self.address = url
                    self.item.button?.toolTip = url.absoluteString
                    if !self.testMode { self.openRoom() }
                }
                _ = output.fileHandleForReading.readDataToEndOfFile()
                break
            }
        }
    }

    @objc func openRoom() {
        guard let url = address else { return }
        if !NSWorkspace.shared.open(url) {
            let alert = NSAlert()
            alert.messageText = chinese ? "請在瀏覽器開啟" : "Open in your browser"
            alert.informativeText = url.absoluteString
            alert.runModal()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openRoom()
        return true
    }

    @objc func quitRoom() {
        let alert = NSAlert()
        alert.messageText = chinese ? "結束房間？" : "End the room?"
        alert.informativeText = chinese ? "所有人將斷線，訊息和暫存附件將被清空。" :
            "Everyone will disconnect. Messages and temporary files will be removed."
        alert.addButton(withTitle: chinese ? "取消" : "Cancel")
        alert.addButton(withTitle: chinese ? "結束並退出" : "End and quit")
        if alert.runModal() == .alertSecondButtonReturn { NSApp.terminate(nil) }
    }

    func fail() {
        if !testMode {
            let alert = NSAlert()
            alert.messageText = chinese ? "無法啟動 LAN Room" : "Unable to start LAN Room"
            alert.runModal()
        }
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ note: Notification) {
        exiting = true
        if let task = server, task.isRunning {
            task.terminate()
            task.waitUntilExit()
        }
    }
}

let application = NSApplication.shared
let host = Host()
application.delegate = host
application.run()
