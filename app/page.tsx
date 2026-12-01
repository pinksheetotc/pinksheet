export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-8 py-20">
      <p className="mb-5 text-sm font-semibold uppercase tracking-[0.28em] text-pink-400">Elysium · Chain 99901</p>
      <h1 className="text-5xl font-semibold tracking-tight sm:text-7xl">PinksheetsOTC</h1>
      <p className="mt-6 max-w-xl text-lg leading-8 text-zinc-400">
        Backend and contracts are being prepared for Elysium. This page is a temporary integration shell for the frontend team.
      </p>
      <div className="mt-12 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <p className="text-sm text-zinc-500">Settlement asset</p>
          <p className="mt-2 font-mono text-sm">USDC · 6 decimals</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <p className="text-sm text-zinc-500">Gas asset</p>
          <p className="mt-2 font-mono text-sm">HYPE · supplied by each wallet</p>
        </div>
      </div>
    </main>
  );
}
