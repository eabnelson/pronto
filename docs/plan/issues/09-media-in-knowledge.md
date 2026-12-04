# Media in Knowledge

Status: completed
Type: task
Blocked by: 06

Store photos, video and files in Knowledge under a folder per Space with signed uploads and signed download URLs. Record what is lost against today's delivery (resized images, video streaming) and whether the frontend or a relay should cover it.

## Answer

Shipped on 4 December 2026 and run in the test workspace: a Post with a photo and a text file, read back, downloaded, and removed with its Post.

- **One protected folder, not one per Space.** The workspace folder is open to every member, so a folder per Space there would lay a private Space's files open. A protected folder is reached only by grants on the folder itself, so the server is the one way in, and it decides by the Post's Space. A person has to create the folder: Zo refuses a protected folder to a Function. If that person leaves the workspace, Zo makes the folder unreachable.
- **Grants.** Zo checks a create at the workspace and again on the folder, so the Function holds create at both, and read and delete on the folder only. A custom policy keeps this to four actions.
- **Uploads pass through the app's server.** Zo's upload address accepts a browser's preflight but answers the upload itself without the header a page needs to read the result, so a page cannot send bytes there. The app's server takes them, adds the MD5, and passes them on. It holds the whole file in memory, hence the 50 MB line.
- **Downloads pass through it too.** Zo's download address lasts five minutes and serves every file as a download. The app's server asks the workspace's server for one, per request, and streams it with the file's own type when that is safe to show and as a download otherwise. Range requests pass through, so video seeks.
- **Lost against Pronto's delivery:** resized copies of photos, video streaming and posters, and location stripping on the server (the apps still strip it before upload). Saving a file takes Zo several seconds, so a Post with files takes about ten seconds a file.
- **Clean-up.** A file leaves the store when its Post is deleted or edited to drop it, and an upload never posted is removed after a day. Zo keeps deleted files in its trash for 30 days.
