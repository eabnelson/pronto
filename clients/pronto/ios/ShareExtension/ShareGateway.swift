import Foundation
import Security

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

    // These service and account names match Rune's generic password entries on iOS.
    private static func query(_ service: String, _ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    private static func read(_ service: String, _ account: String) -> Data? {
        var attributes = query(service, account)
        attributes[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(attributes as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    static func current() -> Self? {
        guard let data = read("Zo Feed (share destinations)", "spaces"),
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
        guard let data = Self.read(service, "token"), !data.isEmpty else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func renew(from old: String, to new: String) {
        guard token == old else { return }
        // Never recreate credentials after the user signs out.
        SecItemUpdate(Self.query(service, "token") as CFDictionary,
                      [kSecValueData as String: Data(new.utf8)] as CFDictionary)
    }
}

// Same request envelope, chunk boundaries and reply shape as the shared Rust client.
final class ShareGateway {
    let context: ShareContext
    private var token: String
    private let session: URLSession
    init(context: ShareContext, token: String, session: URLSession = .shared) {
        self.context = context
        self.token = token
        self.session = session
    }

    private func send(_ request: URLRequest) async throws -> Data {
        var req = request
        req.httpShouldHandleCookies = false
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if let next = http.value(forHTTPHeaderField: "x-zo-feed-token"), !next.isEmpty {
            context.renew(from: token, to: next)
            token = next
        }
        guard (200..<300).contains(http.statusCode) else {
            throw URLError(http.statusCode == 401 ? .userAuthenticationRequired : .badServerResponse)
        }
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
