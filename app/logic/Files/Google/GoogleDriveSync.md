# Google Drive: Folders, changes and files on disk

## The folders

- The root folders are My Drive, Shared with me, and each shared drive.
- Shared with me holds the files and folders that others shared with us, because we may not see their folders.
  It exists only for us, so it has no `fileID`, and we can't add to it.
- A folder can have several files with the same name, so everything is keyed by the file ID,
  and `path` is made of IDs: `/<root ID>/<folder ID>/<file ID>`.
- Our tree has only the folders that the user opened, like with JMAP.

## Changes

- Drive has no push for desktop apps, so we fetch the changes with `changes.list` at the start, when the user opens a folder,
  with the Refresh button, and after our own changes.
- The changes of the user (My Drive and Shared with me) have a page token in the account.
  Each shared drive has its own changes, with its own page token in the `syncState` of its root folder.
- For the first sync, we get the page token before we list the folders, so that we miss no change.
- A removed or trashed file or folder is gone for us. Removing a folder removes all in it,
  because its contents get no changes of their own.
- A change in a folder that we don't know is skipped. When a file that we know moved to a folder that we don't know,
  we add that folder and the folders above it.

## Files on disk

- The file on disk is `<files dir>/files/cloud/<account ID>/<file ID>/<name>`.
  The name goes through `sanitize.filename()`, and `File.assertInFolder()` checks that the path is inside the folder of the account.
- Google Docs, Sheets, Slides and Drawings have no file contents. We download them as `.docx`, `.xlsx`, `.pptx` and `.pdf`, and can't upload them.
  The other Google types (Forms, Sites, etc.) can't be downloaded.
- `GoogleDriveFile.localCopy` is the state of the file on disk, when we last wrote it or uploaded it:
  the `revision` of the server version that it is based on, and the `lastMod` and `size` of the file on disk.
- `GoogleDriveFile.revision` is the current version on the server: `headRevisionId`, or for Google Docs, the modification time.

| On disk | On the server | Then |
|---|---|---|
| unchanged | unchanged | nothing |
| changed | unchanged | Upload as new version of the file |
| unchanged | changed | Delete the file on disk. The next open downloads the new version. |
| changed | changed | Upload the file on disk as new file `<name>-modified-<YY-MM-DD-HH-MM-SS>.<ext>`, and delete the file on disk |
| changed | deleted | The same, in the folder of the deleted file |
| unchanged | deleted | Delete it on disk |

Drive has no conditional update, so right before an upload, we get the current version from the server.
A Google Doc that the user changed on disk is uploaded as new file, as above.

## Up- and downloads

- Downloads come in parts of `chunkSize`, with `Range`. After a broken connection, we get the same part again, and keep the parts before.
  At the end, we compare the MD5 with `md5Checksum`, which also notices when the file changed during the download.
- The parts also go to `<files dir>/files/cloud/<account ID>/<file ID>.partial`, outside the folder of the file,
  so they are never taken for the file. `GoogleDriveFile.partialDownload` is the server version that they are of.
  When the app quit during a download, nothing happens at the next start. When the user opens the file again,
  we get its current version from the server, and if the version, MD5 and size are the same, and the part on disk is not longer,
  we continue after the part on disk. Else we start again.
- Uploads use the resumable upload protocol. After a broken connection, we ask the server how much it got, and continue from there.
  If the server forgot the upload (404 and other client errors), we start again, once.
- For a new version, `GoogleDriveAccount.uploadSessions` keeps the upload URL, and the size and time of the file on disk.
  When the app quit during the upload, nothing happens at the next start. The next upload of the file, e.g. after a save or with the Upload button,
  continues there, if the file on disk has the same size and time and the URL is on the API server, which gets our access token. Else we start again.
  As always before an upload, we first check that the server has no other new version.
- New folders and copies get their ID from `files.generateIds` first, so that trying again after a broken connection does not create them twice.
