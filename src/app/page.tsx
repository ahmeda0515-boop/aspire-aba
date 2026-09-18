export default function Home() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 font-sans dark:bg-black">
      <main className="flex max-w-xl flex-col items-center gap-4 px-6 text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-black dark:text-zinc-50">
          Aspire ABA
        </h1>
        <p className="text-lg leading-8 text-zinc-600 dark:text-zinc-400">
          Project scaffold is up and running. Start building by editing{" "}
          <code className="rounded bg-black/[.06] px-1.5 py-0.5 font-mono text-[0.9em] dark:bg-white/[.08]">
            src/app/page.tsx
          </code>
          .
        </p>
      </main>
    </div>
  );
}
