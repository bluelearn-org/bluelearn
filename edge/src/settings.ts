export type Env = {
  STAGE?: string;
  SITE_ORIGIN?: string;
  CATALOGUE_ORIGIN?: string;
  SUPABASE_URL?: string;
  SUPABASE_KEY?: string;
  ASSETS: Fetcher;
  CATALOGUE_STORE: KVNamespace;
  AUTH_LIMIT: RateLimit;
  PASSWORD_LIMIT: RateLimit;
};

export type Account = { url: string; key: string; cookie: string };

// The catalogue is the address of the separate guide API. A stage without one
// reads its guides from the database of its accounts.
export type Settings =
  | { site: string; catalogue: string; account?: Account }
  | { site: string; catalogue?: undefined; account: Account };

type Rule = (value: string | undefined) => boolean;
type Stage = { site: Rule; catalogue: Rule; account: Rule };

const LIVE_SITE = "https://app.bluelearn.org";
const LIVE_CATALOGUE = "https://api.bluelearn.org";
const BETA_SITE = "https://beta.bluelearn.org";
const BETA_ACCOUNTS = "https://kohuabilgjagqzxvnxwo.supabase.co";

const exactly =
  (origin: string): Rule =>
  (value) =>
    value === origin;

const absent: Rule = (value) => value === undefined;

const loopback: Rule = (value) =>
  value !== undefined &&
  /^http:\/\/127\.0\.0\.1:\d+$/.test(value) &&
  URL.canParse(value);

// The live stage has no accounts until they move to the new database.
const STAGES = new Map<string | undefined, Stage>([
  ["local", { site: loopback, catalogue: loopback, account: loopback }],
  [
    "preview",
    {
      site: loopback,
      catalogue: exactly(LIVE_CATALOGUE),
      account: loopback,
    },
  ],
  [
    "beta",
    {
      site: exactly(BETA_SITE),
      catalogue: absent,
      account: exactly(BETA_ACCOUNTS),
    },
  ],
  [
    "live",
    {
      site: exactly(LIVE_SITE),
      catalogue: exactly(LIVE_CATALOGUE),
      account: absent,
    },
  ],
]);

// Returns nothing when a setting is missing or belongs to another stage.
export function readSettings(env: Env): Settings | undefined {
  const stage = STAGES.get(env.STAGE);
  const { SITE_ORIGIN, CATALOGUE_ORIGIN, SUPABASE_URL, SUPABASE_KEY } = env;

  if (
    !stage?.site(SITE_ORIGIN) ||
    !stage.catalogue(CATALOGUE_ORIGIN) ||
    !stage.account(SUPABASE_URL) ||
    Boolean(SUPABASE_URL) !== Boolean(SUPABASE_KEY)
  )
    return;

  // Cookies are shared across localhost ports, so each stage has its own.
  const account =
    SUPABASE_URL && SUPABASE_KEY
      ? {
          url: SUPABASE_URL,
          key: SUPABASE_KEY,
          cookie: `bl_edge_${env.STAGE}_session`,
        }
      : undefined;

  if (CATALOGUE_ORIGIN)
    return { site: SITE_ORIGIN!, catalogue: CATALOGUE_ORIGIN, account };

  return account && { site: SITE_ORIGIN!, account };
}
