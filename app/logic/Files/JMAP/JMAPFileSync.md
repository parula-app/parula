# Files on disk and on the JMAP server

When the user opens a file of a JMAP account, we download it to disk, and the user edits it there with another app.
This describes how `JMAPFile.syncLocalCopy()` keeps the file on disk and the file on the server in sync.

## What we store

- The file on disk is in `<files dir>/files/cloud/<account ID>/`, at the same path as on the server, e.g. `Docs/Sub/Report.docx`.
  Every name from the server goes through `sanitize.filename()`, and `File.assertInFolder()` checks that the path on disk is inside the folder of the account.
- If the name is already taken on disk, we add a number before the extension: `Report-1.docx`, `Report-2.docx`.
  E.g. `Report?.docx` and `Report.docx` on the server are the same after sanitizing,
  and `Report.docx` and `report.docx` are the same on Windows and macOS.
  Directories don't get a number: Two directories that are the same on disk share it, and their files get numbers.
- `filepathLocal` (in the database) is where the file is on disk, so we find it again after a rename or move on the server.
- When we write the file to disk, we set its modification time to the `modified` time on the server.
- `JMAPFile.localCopy` is the state of the file on disk, when we last wrote it or uploaded it:
  - `blobID`: The server version that the file on disk is based on
  - `lastMod` and `size` of the file on disk
- `JMAPFile.blobID` is the current version on the server.
  Blobs never change, so a new blob ID means new contents.

## When we sync

- The server sends a push notification for `FileNode`. We fetch the changes with `FileNode/changes`, and sync the changed files that we have on disk,
  and those in a changed directory.
- Every minute, we sync all files that we have on disk, because we get no notification when another app changes them. This also retries what failed.
- At login, and with the Refresh button.
- When the user opens the file.

## How we notice changes

- **Changed on disk**: The size or the modification time (in seconds) differs from `localCopy`.
- **Changed on the server**: `blobID` differs from `localCopy.blobID`.
- The user deleted the file on disk: It was only our copy, so we forget it, and the file on the server stays.

## What we do

First, if the file was renamed or moved on the server, or a directory above it, we move the file on disk to its new path.
If another app has the file open and locked it (on Windows), it stays where it is, and the next round tries again.
Directories on disk that are empty afterwards are removed. Then:

| On disk | On the server | Then |
|---|---|---|
| unchanged | unchanged | nothing |
| changed | unchanged | Upload, but only if the server still has the version that the file on disk is based on, see below |
| unchanged | changed | Download, and replace the file on disk. If another app has the file locked, try again in the next round. |
| changed | changed | Conflict, see below |
| changed | deleted | Keep it, see below |
| unchanged | deleted | Delete it on disk |

### Upload only if unchanged on the server

- With draft-ietf-jmap-conditional: `FileNode/set` with `ifUnchangedBy: { <id>: { blobId: <localCopy.blobID> } }`.
- Without it, e.g. Stalwart: `FileNode/get` the `blobId`, compare it, then `FileNode/set` with `ifInState` set to the state of that `get`.
  `ifInState` also fails when another file changed in the meantime, so we try up to 5 times.

If somebody else changed the file in the meantime, we get the new version and continue with the conflict.

### Conflict

The user changed the file on disk, and somebody else changed it differently on the server.

1. Download the server version. If it's the same as the file on disk, both made the same change, and we're done.
2. Rename the file on disk to `<name>-modified-<YY-MM-DD-HH-MM-SS>.<ext>`, with the modification time of the file on disk, in local time.
   E.g. `Report-modified-26-10-21-14-03-59.docx`.
3. Write the server version to the original name on disk.
4. Upload the `-modified-` file to the server, as new file in the same directory.

If the rename fails, because another app has the file open and locked it (on Windows), then:

1. Write the server version to a new file `<name>-server-<YY-MM-DD-HH-MM-SS>.<ext>` on disk, with the modification time on the server, in local time.
2. Create it on the server as new file in the same directory, with the blob of the server version (no upload).
3. The file on disk keeps the user's version. It's now based on the server version, so the next round uploads it.

Either way, both versions are then on disk and on the server, as two files, so the user sees both in the app and on other devices.
If a name is already taken, we add a number on disk, as above, and the server picks a free name.

### Deleted on the server, but changed on disk

We keep the user's changes: Upload it as new file `<name>-modified-<YY-MM-DD-HH-MM-SS>.<ext>`, into the same directory,
or, if that was deleted too, into the closest parent directory that still exists. The file on disk moves there too (unless it's locked).

### Only what changed

If the server has RFC 9404 (`urn:ietf:params:jmap:blob`) or draft-ietf-jmap-blobext (`urn:ietf:params:jmap:blob2`), with `sha-256` in `supportedDigestAlgorithms`,
the download and the upload above transfer only the parts of the file that changed:

- We cut the file into ranges of 256 KB, or larger ones for files over 64 MB, so that there are at most 256 (`splitIntoRanges()`).
- **Download:** `Blob/get` with `offset`, `length` and `digest:sha-256` gives the SHA-256 of each range of `blobID`, the server version.
  We compare them with the SHA-256 of each range of the file on disk, not with those of `localCopy.blobID` on the server:
  Stalwart no longer gives a blob of a file once the file has a new one.
  We download the ranges that differ with `Blob/get` and `data:asBase64`, and also all after the end of the file on disk.
  We check each against its digest, write it into the file on disk at its place, cut the file to the new size, and put the ranges into `contents`, if loaded.
- **Upload:** We compare the SHA-256 of each range of the file on disk with that of `localCopy.blobID` on the server, upload the ranges that differ,
  and make the new blob from them and the other ranges of the old blob (`{ blobId, offset, length }`) with `Blob/upload` (RFC 9404) or `Blob/set` (blobext).
  We check its size and SHA-256, and then set it on the node, as above.
- We transfer the whole file, if the file has only 1 range, if the server lacks the capability, if more than 3/4 of the ranges changed for a download
  (with base64, that's as much as the whole file), or all for an upload, if the file is larger than `maxSizeBlobSet` or needs more than `maxDataSources` parts,
  and if anything goes wrong, e.g. a digest doesn't match, or the server no longer has the old blob.
- An insertion or deletion shifts everything after it, so all later ranges differ, and we transfer the rest of the file from the range where it happened.

### Rounds

A sync of a file runs until nothing changed in the last step, at most 5 rounds.
E.g. an upload finds that the server changed the file in the meantime, so the next round handles the conflict.
