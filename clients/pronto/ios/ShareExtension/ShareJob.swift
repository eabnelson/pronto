import Foundation

/// Sends one shared post: its files, then the post. It outlives the sheet that started it.
final class ShareJob: @unchecked Sendable {
    /// What a closed sheet can be expected to send before iOS suspends it.
    static let backgroundLimit = 12 * 1024 * 1024
    private static let lanes = 3

    let note: PendingShare
    let size: Int
    /// The number of files in the Cloud, out of all of them.
    var onUploaded: (@Sendable (Int, Int) -> Void)?
    /// Called once unless the job was cancelled, with the reason when it failed.
    var onEnd: (@Sendable (Error?) -> Void)?

    /// Whether the app knows about this post. If it doesn't, the sheet must stay open.
    let noted: Bool

    private let gateway: ShareGateway
    private let files: [(name: String, mime: String, data: Data)]
    private let ended = DispatchSemaphore(value: 0)
    private let lock = NSLock()
    private var task: Task<Void, Never>?
    private var detached = false
    private var over = false

    init(gateway: ShareGateway, note: PendingShare, files: [(name: String, mime: String, data: Data)]) {
        self.gateway = gateway
        self.note = note
        self.files = files
        noted = note.add()
        size = files.reduce(0) { $0 + $1.data.count }
        // The app treats a note that stays silent as cut off.
        let id = note.id
        gateway.onProgress = { PendingShare.change(id) { _ in } }
    }

    /// The sheet has closed, so a failure can only be shown by the app.
    var isDetached: Bool { lock.withLock { detached } }
    /// False if the job already ended: its result then still belongs to the open sheet.
    @discardableResult func detach() -> Bool {
        let first = lock.withLock {
            if over { return false }
            detached = true
            return true
        }
        if first { stayAwake() }
        return first
    }

    func start() {
        let work = Task.detached { [self] in
            var failure: Error?
            do { try await send() } catch { failure = error }
            end(failure)
        }
        lock.withLock { task = work }
    }

    /// Holds the process awake until the block returns. iOS calls it again when time runs out.
    private func stayAwake() {
        #if os(iOS)
        ProcessInfo.processInfo.performExpiringActivity(withReason: "Finish posting") { [self] expired in
            if expired {
                interrupt()
            } else {
                ended.wait()
                ended.signal()
            }
        }
        #endif
    }

    func cancel() {
        guard finish() else { return }
        task?.cancel()
        PendingShare.remove(note.id)
        ended.signal()
    }

    /// iOS is about to suspend the sheet. Leave the post to the app.
    func interrupt() {
        guard finish() else { return }
        PendingShare.change(note.id) { $0.failed = true }
        task?.cancel()
        ended.signal()
    }

    private func finish() -> Bool {
        lock.withLock {
            defer { over = true }
            return !over
        }
    }

    private func end(_ failure: Error?) {
        guard finish() else { return }
        // Nothing can detach the job after `finish`.
        if failure != nil && isDetached {
            PendingShare.change(note.id) { $0.failed = true }
        } else {
            // Delivered, or the open sheet shows the failure and can retry it.
            PendingShare.remove(note.id)
        }
        onEnd?(failure)
        ended.signal()
    }

    private func send() async throws {
        var ids = [String?](repeating: nil, count: files.count)
        try await withThrowingTaskGroup(of: (Int, String).self) { group in
            var next = 0
            func add() {
                guard next < files.count else { return }
                let index = next
                next += 1
                group.addTask { [self] in
                    let file = files[index]
                    return (index, try await gateway.upload(space: note.spaceId, name: file.name,
                                                            mime: file.mime, data: file.data))
                }
            }
            for _ in 0..<Self.lanes { add() }
            var done = 0
            while let (index, id) = try await group.next() {
                ids[index] = id
                done += 1
                if done == files.count {
                    // From here the app can finish the post by itself.
                    PendingShare.change(note.id) { $0.artifacts = ids.compactMap { $0 } }
                }
                onUploaded?(done, files.count)
                add()
            }
        }
        // Signing out in the app removes both, and stops the post.
        guard gateway.context.token != nil, !noted || PendingShare.all().contains(where: { $0.id == note.id })
        else { throw URLError(.userAuthenticationRequired) }
        try await gateway.post(space: note.spaceId, text: note.text, artifacts: ids.compactMap { $0 }, clientId: note.id)
    }
}
