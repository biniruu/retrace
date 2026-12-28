import { connection } from "next/server";

// Rendered per request, only to compare its CPU cost with the static shell.
export default async function SsrPage() {
  await connection();
  return (
    <main>
      <h1>Server-rendered probe</h1>
      <ul>
        {Array.from({ length: 50 }, (_, i) => (
          <li key={i}>Row {i + 1}</li>
        ))}
      </ul>
    </main>
  );
}
