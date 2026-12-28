# OpenAI API: preview project model IDs

This is a local, human-operated API connection, separate from both **Notion** and
**ChatGPT**. It is not a ChatGPT login, app, subscription, or conversation import.

1. On a trusted computer with Node 22+, open a private interactive terminal in the
   Bridge checkout. Do not run this in CI, shared sessions or terminal recordings.
2. Run `node scripts/openai-operator.mjs`. It accepts **no command-line arguments**,
   does not look up environment keys, and will not take a key through a pipe.
3. Type `CONNECT` to authorize one authenticated **GET** to
   `https://api.openai.com/v1/models`. Then enter your own OpenAI project key
   (`sk-proj-…`) at the **hidden** prompt. These prompts do not echo.
   Enter alone at either prompt cancels without a request. Prefer a restricted
   project key allowing only model listing. Never paste a key into chat or a web form.
4. The terminal displays at most 100 model IDs from the first returned page. Large,
   malformed or redirected responses are not accepted. No retry or pagination is
   automatic. Listing does not prove a model can be used for chat or that inference
   is within quota. No prompt, inference, usage, files, chats, or billing request is made.
5. Press Enter to disconnect and close the preview. Nothing is saved to disk; this
   process does not re-use the key. Disconnecting is local: revoke the key separately
   in OpenAI project settings if needed.

This command neither starts the MCP server nor adds a model-callable tool. Its
output is not attached to Harness, sent to ChatGPT or published in the directory.

Official references: [List models](https://developers.openai.com/api/reference/resources/models/methods/list)
and [project-scoped keys and permissions](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform).
