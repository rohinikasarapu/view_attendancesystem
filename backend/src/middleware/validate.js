'use strict';
/** Parse req.body / req.query / req.params with a zod schema and replace with the parsed value. */
const validate = (schema, source = 'body') => (req, res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) return next(result.error);
  req[source] = result.data;
  return next();
};
module.exports = validate;
