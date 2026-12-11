# Mozilla Monitor

## Redis outages are outages

Monitor caches the breach catalog in Redis. When a Redis read fails, the code
reads Postgres instead, uncached. That fallback is not safe under load.
Postgres has a pool of five connections (`src/db/knexfile.ts`), shared
process-wide, and every page view already uses it.

On 2026-09-03, Redis hit its `maxclients` limit. Every breach read fell through
to Postgres, the uncached reads used up the pool, and pages hung for almost
seven hours (IIM-333). See the cache-fault paragraph in
[breach-read-path.md](docs/architecture/flows/breach-read-path.md).

So treat a Redis failure as a real outage, not a warning. For example, a health
check should fail when Redis does.
