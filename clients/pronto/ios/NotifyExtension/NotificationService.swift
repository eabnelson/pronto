import CryptoKit
import Foundation
import Intents
import Security
import UserNotifications

/// Zero-knowledge Notification Service Extension for Pronto on iOS.
///
/// Decrypts AES-256-GCM sealed push notes (`userInfo["s"]`) using the per-Cloud 32-byte keys
/// stored in the shared Keychain (`Zo Feed (push targets)` / `targets`), populates rich title,
/// subtitle, body, and optional relative-path avatar/image attachments, and donates an
/// `INSendMessageIntent` so iOS displays Communication Notification sender avatars.
@objc(NotificationService)
final class NotificationService: UNNotificationServiceExtension {
    private static let maxMediaBytes = 4 * 1024 * 1024
    private static let allowedMediaPrefixes = [
        "/artifacts/",
        "/api/studio/spaces/",
        "/demo-",
        "/agent-icons/",
    ]

    private let stateLock = NSLock()
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttemptContent: UNMutableNotificationContent?
    private var enrichmentTask: Task<Void, Never>?

    private struct PushTarget: Decodable {
        let workspaceId: String
        let workspaceName: String
        let origin: String
        let deviceId: String
        let sealKey: String
    }

    private struct SealedPushNote: Decodable {
        let v: Int
        let kind: String
        let workspaceId: String
        let spaceId: String?
        let spaceName: String?
        let postId: String?
        let threadId: String?
        let actorName: String?
        let actorAvatar: String?
        let text: String?
        let picture: String?
        let time: Int64
    }

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        let mutable = (request.content.mutableCopy() as? UNMutableNotificationContent)
            ?? UNMutableNotificationContent()

        stateLock.lock()
        self.contentHandler = contentHandler
        self.bestAttemptContent = mutable
        stateLock.unlock()

        guard let sealed = request.content.userInfo["s"] as? String,
              let raw = decodeBase64Url(sealed),
              let (target, note) = decryptNote(raw) else {
            deliver(mutable)
            return
        }

        // Populate decrypted text immediately so even if image enrichment times out, the user
        // always gets the real decrypted notification rather than the generic fallback.
        applyText(note: note, target: target, to: mutable)

        let avatarPath = safeRelativePath(note.actorAvatar)
        let picturePath = safeRelativePath(note.picture)
        guard avatarPath != nil || picturePath != nil else {
            deliver(mutable)
            return
        }

        // Work on a dedicated copy inside the async task so `serviceExtensionTimeWillExpire()`
        // can safely deliver `bestAttemptContent` without racing mutations on `.attachments`.
        let workCopy = (mutable.mutableCopy() as? UNMutableNotificationContent)
            ?? UNMutableNotificationContent()
        let token = readBearerToken(origin: target.origin)
        let task = Task { [weak self] in
            guard let self else { return }
            var finalContent: UNNotificationContent = workCopy

            if let picturePath,
               let bytes = await fetchRelativeMedia(origin: target.origin, path: picturePath, token: token),
               let attachment = writeAttachment(bytes: bytes) {
                workCopy.attachments = [attachment]
            }

            if !Task.isCancelled,
               let avatarPath,
               let bytes = await fetchRelativeMedia(origin: target.origin, path: avatarPath, token: token),
               let updated = await applyCommunicationAvatar(
                   content: workCopy,
                   note: note,
                   target: target,
                   avatarBytes: bytes
               ) {
                finalContent = updated
            }

            if !Task.isCancelled {
                self.deliver(finalContent)
            }
        }

        stateLock.lock()
        if self.contentHandler == nil {
            stateLock.unlock()
            task.cancel()
        } else {
            self.enrichmentTask = task
            stateLock.unlock()
        }
    }

    override func serviceExtensionTimeWillExpire() {
        stateLock.lock()
        let task = enrichmentTask
        enrichmentTask = nil
        let best = bestAttemptContent
        stateLock.unlock()

        task?.cancel()
        if let best {
            deliver(best)
        }
    }

    private func deliver(_ content: UNNotificationContent) {
        stateLock.lock()
        let handler = contentHandler
        contentHandler = nil
        enrichmentTask = nil
        stateLock.unlock()
        handler?(content)
    }

    private func applyText(
        note: SealedPushNote,
        target: PushTarget,
        to content: UNMutableNotificationContent
    ) {
        let actor = note.actorName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let space = note.spaceName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let cloud = target.workspaceName.trimmingCharacters(in: .whitespacesAndNewlines)

        if !actor.isEmpty {
            content.title = actor
            content.subtitle = !space.isEmpty ? space : cloud
        } else if !space.isEmpty {
            content.title = space
            content.subtitle = cloud
        } else if !cloud.isEmpty {
            content.title = cloud
        }

        let bodyText = note.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !bodyText.isEmpty {
            content.body = bodyText
        } else {
            switch note.kind {
            case "reply": content.body = "Replied in your Cloud."
            case "mention": content.body = "Mentioned you."
            case "agent": content.body = "Agent replied."
            case "test": content.body = "Push notifications are working."
            default: content.body = "New post in your Cloud."
            }
        }

        content.threadIdentifier = note.threadId ?? note.postId ?? note.spaceId ?? target.workspaceId

        var destination: [String: Any] = [
            "origin": target.origin,
            "workspace": target.workspaceId,
            "time": note.time,
        ]
        if let postId = note.postId { destination["post"] = postId }
        if let threadId = note.threadId { destination["thread"] = threadId }
        if let spaceId = note.spaceId { destination["space"] = spaceId }
        if let jsonData = try? JSONSerialization.data(withJSONObject: destination),
           let jsonString = String(data: jsonData, encoding: .utf8) {
            var info = content.userInfo
            info["destination"] = jsonString
            content.userInfo = info
        }
    }

    private func decryptNote(_ combined: Data) -> (PushTarget, SealedPushNote)? {
        guard let targetBytes = readKeychain(service: "Zo Feed (push targets)", account: "targets"),
              let targets = try? JSONDecoder().decode([PushTarget].self, from: targetBytes),
              let sealedBox = try? AES.GCM.SealedBox(combined: combined) else {
            return nil
        }
        let decoder = JSONDecoder()
        for target in targets {
            guard let keyData = decodeHex(target.sealKey), keyData.count == 32 else { continue }
            let key = SymmetricKey(data: keyData)
            guard let plain = try? AES.GCM.open(sealedBox, using: key),
                  let note = try? decoder.decode(SealedPushNote.self, from: plain),
                  note.v == 1,
                  note.workspaceId == target.workspaceId else {
                continue
            }
            return (target, note)
        }
        return nil
    }

    private func readKeychain(service: String, account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else {
            return nil
        }
        return result as? Data
    }

    private func readBearerToken(origin: String) -> String? {
        // Prefer the `AfterFirstUnlockThisDeviceOnly` token mirror so lock-screen pushes can
        // authenticate media/avatar fetches while the device is locked.
        if let data = readKeychain(service: "Zo Feed (push token)", account: origin),
           let token = String(data: data, encoding: .utf8),
           !token.isEmpty {
            return token
        }
        guard let data = readKeychain(service: "Zo Feed (\(origin))", account: "token"),
              let token = String(data: data, encoding: .utf8),
              !token.isEmpty else {
            return nil
        }
        return token
    }

    /// Only allows safe relative media paths against the saved Cloud origin (no SSRF or traversal).
    private func safeRelativePath(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("/"),
              !trimmed.hasPrefix("//"),
              !trimmed.contains("\\"),
              !trimmed.contains("..") else {
            return nil
        }
        if trimmed.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f }) {
            return nil
        }
        let lower = trimmed.lowercased()
        if lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c") {
            return nil
        }
        guard Self.allowedMediaPrefixes.contains(where: { trimmed.hasPrefix($0) }) else {
            return nil
        }
        return trimmed
    }

    private func fetchRelativeMedia(origin: String, path: String, token: String?) async -> Data? {
        guard let base = URL(string: origin),
              base.scheme == "https",
              let baseHost = base.host,
              !baseHost.isEmpty,
              let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.scheme == "https",
              url.host == baseHost,
              url.port == base.port else {
            return nil
        }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 2.5
        config.timeoutIntervalForResource = 3.0
        config.httpShouldSetCookies = false
        let session = URLSession(configuration: config, delegate: NoRedirectDelegate(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        var req = URLRequest(url: url)
        req.httpShouldHandleCookies = false
        if let token {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        do {
            let (asyncBytes, response) = try await session.bytes(for: req)
            guard let http = response as? HTTPURLResponse,
                  (200..<300).contains(http.statusCode) else {
                return nil
            }
            let contentType = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
            guard contentType.hasPrefix("image/") else {
                return nil
            }
            if http.expectedContentLength > Int64(Self.maxMediaBytes) {
                return nil
            }
            var data = Data()
            if http.expectedContentLength > 0 {
                data.reserveCapacity(Int(http.expectedContentLength))
            }
            for try await byte in asyncBytes {
                if Task.isCancelled {
                    return nil
                }
                data.append(byte)
                if data.count > Self.maxMediaBytes {
                    return nil
                }
            }
            return data.isEmpty ? nil : data
        } catch {
            return nil
        }
    }

    private func sniffAttachmentExtension(_ bytes: Data) -> String? {
        guard bytes.count >= 12 else { return nil }
        let b = [UInt8](bytes.prefix(12))
        if b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47
            && b[4] == 0x0D && b[5] == 0x0A && b[6] == 0x1A && b[7] == 0x0A
        {
            return "png"
        }
        if b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x38
            && (b[4] == 0x37 || b[4] == 0x39) && b[5] == 0x61
        {
            return "gif"
        }
        if b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF {
            return "jpg"
        }
        // `UNNotificationAttachment` rejects WebP; return nil cleanly rather than writing a temp file.
        if b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46
            && b[8] == 0x57 && b[9] == 0x45 && b[10] == 0x42 && b[11] == 0x50
        {
            return nil
        }
        return nil
    }

    private func writeAttachment(bytes: Data) -> UNNotificationAttachment? {
        guard let ext = sniffAttachmentExtension(bytes) else {
            return nil
        }
        let fileUrl = FileManager.default.temporaryDirectory
            .appendingPathComponent("pronto-notify-\(UUID().uuidString).\(ext)")
        do {
            try bytes.write(to: fileUrl, options: .atomic)
            return try UNNotificationAttachment(identifier: "media", url: fileUrl)
        } catch {
            try? FileManager.default.removeItem(at: fileUrl)
            return nil
        }
    }

    private func applyCommunicationAvatar(
        content: UNMutableNotificationContent,
        note: SealedPushNote,
        target: PushTarget,
        avatarBytes: Data
    ) async -> UNNotificationContent? {
        let trimmedActor = note.actorName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let trimmedCloud = target.workspaceName.trimmingCharacters(in: .whitespacesAndNewlines)
        let senderName = !trimmedActor.isEmpty
            ? trimmedActor
            : (!trimmedCloud.isEmpty ? trimmedCloud : "Pronto")
        let handle = INPersonHandle(value: senderName, type: .unknown)
        let avatar = INImage(imageData: avatarBytes)
        let sender = INPerson(
            personHandle: handle,
            nameComponents: nil,
            displayName: senderName,
            image: avatar,
            contactIdentifier: nil,
            customIdentifier: !trimmedActor.isEmpty ? trimmedActor : nil
        )
        let intent = INSendMessageIntent(
            recipients: nil,
            outgoingMessageType: .outgoingMessageText,
            content: content.body,
            speakableGroupName: note.spaceName
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .flatMap { $0.isEmpty ? nil : INSpeakableString(spokenPhrase: $0) },
            conversationIdentifier: content.threadIdentifier,
            serviceName: nil,
            sender: sender,
            attachments: nil
        )
        intent.setImage(avatar, forParameterNamed: \.sender)
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        try? await interaction.donate()
        return try? content.updating(from: intent)
    }

    private func decodeBase64Url(_ input: String) -> Data? {
        var b64 = input
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let rem = b64.count % 4
        if rem > 0 {
            b64.append(String(repeating: "=", count: 4 - rem))
        }
        return Data(base64Encoded: b64)
    }

    private func decodeHex(_ hex: String) -> Data? {
        let clean = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count % 2 == 0 else { return nil }
        var out = Data(capacity: clean.count / 2)
        var idx = clean.startIndex
        while idx < clean.endIndex {
            let next = clean.index(idx, offsetBy: 2)
            guard let byte = UInt8(clean[idx..<next], radix: 16) else { return nil }
            out.append(byte)
            idx = next
        }
        return out
    }
}

private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        // Never follow redirects from notification fetches so bearer tokens cannot leak cross-origin.
        completionHandler(nil)
    }
}
