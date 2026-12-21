import { identity } from "@/auth";
import { statements } from "@/server/statements";
import { dispatch } from "@/server/api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path: string[] }> };
async function route(request: Request, { params }: Context) {
  const { id, approved } = await identity();
  if (!approved)
    return Response.json(
      { message: "Sign in with an approved account." },
      { status: id ? 403 : 401 },
    );
  if (request.method !== "GET") {
    const origin = request.headers.get("origin");
    if (
      !origin ||
      origin !==
        (process.env.AUTH_URL
          ? new URL(process.env.AUTH_URL).origin
          : new URL(request.url).origin)
    )
      return Response.json(
        { message: "Invalid request origin." },
        { status: 403 },
      );
  }
  const {path}=await params;
  if(path.length===1 && path[0]==="statements" && id) return statements(id,request);
  return dispatch(request, path);
}
export {
  route as GET,
  route as POST,
  route as PATCH,
  route as PUT,
  route as DELETE,
};
