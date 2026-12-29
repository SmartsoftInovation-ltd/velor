const dbConfig = {
  databaseName: "jahir",
};

// status code constant
const statusCodes = {
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  GONE: 410,
  UNPROCESSABLE: 422,
  TOO_MANY_REQUESTS: 429,
  SERVER_ERROR: 500,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
};

// Password policy — deliberately permissive on character content (any
// characters are allowed), with only a minimum length enforced. Every place
// that accepts a password reads this so the rule cannot drift between
// registration, admin-created users, password change, and password reset.
const PASSWORD_MIN_LENGTH = 4;
const PASSWORD_MIN_MESSAGE = `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`;
// Platform operators (Platform Console): sign-in also needs an SMS code
const PLATFORM_PASSWORD_MIN_LENGTH = 6;

module.exports = {
  dbConfig,
  statusCodes,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MIN_MESSAGE,
  PLATFORM_PASSWORD_MIN_LENGTH,
};
