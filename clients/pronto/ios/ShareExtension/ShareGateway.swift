import Foundation
import Security

/// The Keychain items shared with the app. Service and account names match Rune's generic
/// password entries on iOS.
enum ShareKeychain {
    #if SHARE_CHECK
    // `scripts/check-ios-share` runs on a Mac and must not touch its real Keychain.
    nonisolated(unsafe) static var memory: [String: Data] = [:]
    static func read(_ service: String, _ account: String) -> Data? { memory[service + account] }
    static func update(_ service: String, _ account: String, _ data: Data) -> OSStatus {
        guard memory[service + account] != nil else { return errSecItemNotFound }
        memory[service + account] = data
        return errSecSuccess
    }
    static func add(_ service: String, _ account: String, _ data: Data) -> OSStatus {
        memory[service + account] = data
        return errSecSuccess
    }
    static func delete(_ service: String, _ account: String) { memory[service + account] = nil }
    #else
    private static func query(_ service: String, _ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    static func read(_ service: String, _ account: String) -> Data? {
        var attributes = query(service, account)
        attributes[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(attributes as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    static func update(_ service: String, _ account: String, _ data: Data) -> OSStatus {
        SecItemUpdate(query(service, account) as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    }

    /// Readable while the phone is locked, which is when a long upload may end.
    static func add(_ service: String, _ account: String, _ data: Data) -> OSStatus {
        var item = query(service, account)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil)
    }

    static func delete(_ service: String, _ account: String) {
        SecItemDelete(query(service, account) as CFDictionary)
    }
    #endif
}

struct ShareContext: Decodable, Equatable {
    struct Space: Decodable, Equatable {
        let id: String
        let name: String
        let emoji: String?
        // Missing until the app next saves its Spaces.
        let about: String?
    }
    let origin: String
    let workspaceId: String
    let workspaceName: String
    let me: String?
    let defaultSpaceId: String?
    let spaces: [Space]

    static func current() -> Self? {
        guard let data = ShareKeychain.read("Zo Feed (share destinations)", "spaces"),
              let context = try? JSONDecoder().decode(Self.self, from: data),
              URL(string: context.origin)?.scheme == "https",
              !context.spaces.isEmpty else { return nil }
        return context
    }

    /// Whether a post written for `other` still belongs here. Names and order may have changed.
    func isSameCloud(as other: Self) -> Bool {
        origin == other.origin && workspaceId == other.workspaceId
    }

    private var service: String { "Zo Feed (\(origin))" }
    var token: String? {
        guard let data = ShareKeychain.read(service, "token"), !data.isEmpty else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func renew(from old: String, to new: String) {
        guard token == old else { return }
        // Never recreate credentials after the user signs out.
        _ = ShareKeychain.update(service, "token", Data(new.utf8))
    }
}

/// A post the sheet is still sending. The app reads the same note (`feed-ui/src/shares.rs`), shows
/// the post finishing on the timeline, and offers to retry it if the sheet was cut off.
struct PendingShare: Codable, Equatable {
    let id: String
    let origin: String
    let workspaceId: String
    let spaceId: String
    let text: String
    let files: Int
    /// Every file's id, or none until all of them are in the Cloud.
    var artifacts: [String] = []
    var failed = false
    var updatedAt = Int64(Date().timeIntervalSince1970 * 1000)

    private static let lock = NSLock()
    private static let service = "Zo Feed (pending shares)"
    private static let account = "posts"

    static func all() -> [PendingShare] {
        ShareKeychain.read(service, account)
            .flatMap { try? JSONDecoder().decode([PendingShare].self, from: $0) } ?? []
    }

    /// Without the note a cut-off post would vanish, so the sheet must then stay open.
    func add() -> Bool {
        Self.lock.withLock {
            guard let data = try? JSONEncoder().encode(Self.all().filter { $0.id != id } + [self]) else { return false }
            var status = ShareKeychain.update(Self.service, Self.account, data)
            if status == errSecItemNotFound {
                status = ShareKeychain.add(Self.service, Self.account, data)
            }
            return status == errSecSuccess
        }
    }

    /// Changes a note that is still there. The app removes it on sign-out or once it takes over.
    static func change(_ id: String, _ edit: (inout PendingShare) -> Void) {
        lock.withLock {
            var shares = all()
            guard let index = shares.firstIndex(where: { $0.id == id }) else { return }
            edit(&shares[index])
            shares[index].updatedAt = Int64(Date().timeIntervalSince1970 * 1000)
            store(shares)
        }
    }

    static func remove(_ id: String) {
        lock.withLock { store(all().filter { $0.id != id }) }
    }

    private static func store(_ shares: [PendingShare]) {
        if shares.isEmpty {
            ShareKeychain.delete(service, account)
        } else if let data = try? JSONEncoder().encode(shares) {
            _ = ShareKeychain.update(service, account, data)
        }
    }
}

// Same request envelope, chunk boundaries and reply shape as the shared Rust client.
final class ShareGateway: @unchecked Sendable {
    let context: ShareContext
    /// Called after each accepted piece, from any thread.
    var onProgress: (@Sendable () -> Void)?
    private let lock = NSLock()
    private var token: String
    private let session: URLSession
    init(context: ShareContext, token: String, session: URLSession = .shared) {
        self.context = context
        self.token = token
        self.session = session
    }

    /// A dropped connection is worth another try. Posting twice is safe: the Cloud keeps one post
    /// for each `clientId`, and a repeated piece replaces itself.
    private func send(_ request: URLRequest) async throws -> Data {
        for attempt in 0..<2 {
            do {
                return try await sendOnce(request)
            } catch let error as URLError where [.networkConnectionLost, .timedOut, .cannotConnectToHost,
                                                 .notConnectedToInternet, .dnsLookupFailed].contains(error.code) {
                try await Task.sleep(nanoseconds: UInt64(attempt + 1) * 1_000_000_000)
            } catch let error as URLError where error.code == .userAuthenticationRequired {
                // The app may have renewed the sign-in while the sheet was sending.
                guard let fresh = context.token, lock.withLock({
                    defer { token = fresh }
                    return token != fresh
                }) else { throw error }
            }
        }
        return try await sendOnce(request)
    }

    private func sendOnce(_ request: URLRequest) async throws -> Data {
        var req = request
        let token = lock.withLock { self.token }
        req.httpShouldHandleCookies = false
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if let next = http.value(forHTTPHeaderField: "x-zo-feed-token"), !next.isEmpty {
            lock.withLock {
                // Another file may have renewed it already.
                guard self.token == token else { return }
                context.renew(from: token, to: next)
                self.token = next
            }
        }
        switch http.statusCode {
        case 200..<300: break
        case 401: throw URLError(.userAuthenticationRequired)
        case 502...504: throw URLError(.cannotConnectToHost)
        default: throw URLError(.badServerResponse)
        }
        onProgress?()
        return data
    }

    private func action(_ name: String, _ input: [String: Any]) async throws -> [String: Any] {
        guard let url = URL(string: context.origin + "/api/studio/actions") else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("1", forHTTPHeaderField: "x-studio-four-content")
        req.httpBody = try JSONSerialization.data(withJSONObject: [
            "studioId": context.workspaceId, "actionId": name, "input": input
        ])
        let data = try await send(req)
        guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              result["ok"] as? Bool == true, let value = result["value"] as? [String: Any],
              let payload = value["data"] as? [String: Any] else { throw URLError(.badServerResponse) }
        return payload
    }

    func post(space: String, text: String, artifacts: [String], clientId: String) async throws {
        _ = try await action("studio.post.create", [
            "destinationId": space, "clientId": clientId, "text": text, "artifactIds": artifacts
        ])
    }

    func upload(space: String, name: String, mime: String, data: Data) async throws -> String {
        let prep = try await action("artifact.upload.prepare", [
            "resourceId": space, "payload": ["size": data.count, "mimeType": mime]
        ])
        guard let intent = prep["uploadIntentId"] as? String,
              let path = prep["uploadUrl"] as? String, path.hasPrefix("/api/studio/uploads/"),
              let url = URL(string: context.origin + path) else { throw URLError(.badURL) }
        let chunk = 3 * 1024 * 1024
        for start in stride(from: 0, to: data.count, by: chunk) {
            let end = min(start + chunk, data.count)
            var req = URLRequest(url: url)
            req.httpMethod = "PUT"
            req.httpBody = data.count <= chunk ? data : data.subdata(in: start..<end)
            req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            if data.count > chunk {
                req.setValue("\(start)-\(end - 1)/\(data.count)", forHTTPHeaderField: "x-upload-range")
            }
            _ = try await send(req)
        }
        let done = try await action("artifact.upload.complete", [
            "resourceId": space,
            "payload": ["uploadIntentId": intent, "name": name, "kind": "uploaded_file"]
        ])
        guard let id = done["artifactId"] as? String else { throw URLError(.badServerResponse) }
        return id
    }
}
