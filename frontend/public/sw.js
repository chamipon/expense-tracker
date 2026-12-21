// Never cache the ledger, session, or a signed-in page on the device.
self.addEventListener("fetch", (event) => {
  if (
    event.request.mode !== "navigate" ||
    new URL(event.request.url).origin !== self.location.origin
  )
    return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hearth</title><main style="font:17px system-ui;color:#15305a;max-width:28rem;margin:15vh auto;padding:24px"><h1>Hearth is offline</h1><p>Reconnect to see your household and add expenses.</p><a href="/">Try again</a></main>',
          {
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          },
        ),
    ),
  );
});
