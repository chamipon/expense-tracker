// Minimal controller contract shared by the Next handlers and local API.
import type { Request as ExpressRequest } from "express";
export type Request = Pick<ExpressRequest, "method" | "params" | "body">;
export interface Response {
  status(code: number): Response;
  json(value: unknown): unknown;
  end(): unknown;
  send(): unknown;
  sendStatus(code: number): unknown;
}
export type Controller = (req: Request, res: Response) => Promise<unknown>;
