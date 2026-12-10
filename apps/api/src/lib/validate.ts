import type { Request } from "express";
import { z } from "zod";

/** No query parameters: the API takes none, so any is a mistake or a probe. */
export const noQuery = z.object({}).strict();
/** No body, or an empty JSON object. */
export const noBody = z.union([z.undefined(), z.object({}).strict()]);
/** No path parameters. */
export const noParams = z.object({}).strict();
/** A route like /documents/:id, where id is one of our UUIDs. */
export const idParams = z.object({ id: z.string().uuid("That isn't a valid document id.") }).strict();

/**
 * Validates every part of a request with zod. Each route names the schema for
 * its params, query and body; a part it leaves out must be empty. Throws a
 * ZodError, which the error handler turns into 400 invalid_request.
 */
export function validate<P extends z.ZodType = typeof noParams, Q extends z.ZodType = typeof noQuery, B extends z.ZodType = typeof noBody>(
  req: Request,
  schemas: { params?: P; query?: Q; body?: B } = {},
): { params: z.infer<P>; query: z.infer<Q>; body: z.infer<B> } {
  // multer and the JSON parser can leave a null-prototype object or nothing at all.
  const body = req.body === undefined || req.body === null ? undefined : { ...req.body };
  return {
    params: (schemas.params ?? noParams).parse({ ...req.params }) as z.infer<P>,
    query: (schemas.query ?? noQuery).parse({ ...req.query }) as z.infer<Q>,
    body: (schemas.body ?? noBody).parse(body) as z.infer<B>,
  };
}
