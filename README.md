# Ustaz (أستاذ): AI tutor web app

Upload a book (PDF or TXT) and chat with a tutor that explains it, studies it section by section, quizzes you, and tracks your understanding. Mobile-first, Arabic/English, free-text chat.

- PDFs are parsed in the browser (pdf.js), so file size is not limited by the server. Text chunks go to Supabase.
- Retrieval: BM25 over chunks with page citations. Tutor: Gemini with a teaching-expertise system prompt (`lib/kb.js`).
- Backend: Vercel serverless functions in `api/`. No dependencies.

## Setup
1. Supabase: run `schema.sql` in the SQL editor.
2. Vercel env vars: `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (never commit them).
3. Deploy: connect this repo in Vercel, or `npx vercel deploy --prod`.

Local: copy `.env.example` to `.env`, then `node dev.js`.
