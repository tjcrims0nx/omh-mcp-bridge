# Use one connector preview in a Harness conversation

Saving an attachment is optional. Nothing is attached to a conversation, sent to a model, or published when you connect an account, preview an item, or save a file.

| Where you previewed the item | How to save |
| --- | --- |
| Google Docs operator page | Choose and preview one document. Select **Review local text attachment**, inspect the exact file text, then **Save this .txt**. Cancel discards the export review. |
| GitHub or Notion operator terminal | After reading the one selected repository summary or page, type **REVIEW**. Inspect the exact file text, then type **SAVE**. Press Enter at either prompt to finish without writing a file. |

The file includes its provider and item name, plus up to 16 KiB of UTF-8 **including those labels**. Large previews are marked as excerpts; unsupported Notion content is marked partial. These are human-readable source labels, not proof of authorship. A repository summary contains issue/PR numbers and titles, not source files or comments. Treat the content as third-party material; check it for sensitive text before saving. No background synchronization or live link is created.

In Harness, use **+ → Files**, select the saved `.txt`, check the draft, then press **Send** only when ready. Revoke or disconnect stops account access; it does not erase a file you explicitly saved, browser downloads, terminal scrollback, or a later chat message. Delete local copies yourself. Terminal exports use a unique system temporary directory; its path is printed once saved. On POSIX the directory is mode 0700 and the file 0600; the OS may clear temporary files. Google saves via the browser download UI. Bridge does not choose a conversation or read arbitrary files.

This is a local file handoff, **not** a signed-in connector picker inside Harness. The receiving desktop/browser's real [file picker](https://github.com/tjcrims0nx/openmind-harness/blob/f896fa80feda9285103d5f3e31738eb8756c28f0/frontend-next/src/FileTools.tsx#L139-L154) and [UTF-8 attachment reader](https://github.com/tjcrims0nx/openmind-harness/blob/f896fa80feda9285103d5f3e31738eb8756c28f0/frontend-next/src/chatFiles.ts#L17-L43) accept these files. It does not move a file between devices, provide an iPhone sign-in flow, grant the model tools for your accounts, or alter existing tool permissions.
