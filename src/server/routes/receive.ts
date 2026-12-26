import type { FastifyInstance } from "fastify";
import { parseIncomingMail } from "../../mail/receive.js";
import { importParsedMail, receiveBuffer } from "../../receive/import.js";
import { readPdfForConfirmation } from "../../receive/pdf-read.js";
import { notify, sessionFrom, type AppContext } from "../context.js";

export async function registerReceiveRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/receive/upload", async (request) => {
    const session = sessionFrom(ctx, request);
    const file = await request.file();
    if (!file) throw new Error("A file is required.");
    const received = await receiveBuffer(ctx.store, session, file.filename, file.mimetype, await file.toBuffer());
    await notify(ctx, session, "invoice.received", received);
    return received;
  });

  app.post("/receive/email", async (request) => {
    const session = sessionFrom(ctx, request);
    const body = request.body as { raw?: string } | string;
    const raw = typeof body === "string" ? body : body.raw;
    if (!raw) throw new Error("Raw email content is required.");
    const received = await importParsedMail(ctx.store, session, await parseIncomingMail(raw));
    await notify(ctx, session, "invoice.received", received);
    return received;
  });

  app.post("/receive/pdf", async (request) => {
    const session = sessionFrom(ctx, request);
    const file = await request.file();
    if (!file) throw new Error("A PDF is required.");
    const buffer = await file.toBuffer();
    const read = await readPdfForConfirmation(buffer);
    const pending = ctx.store.savePending(session, read.text, "pdf", { content: buffer, name: file.filename, mime: "application/pdf" });
    return { pending, read };
  });

}
