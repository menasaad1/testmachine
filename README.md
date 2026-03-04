# Backend Service

NestJS backend with:

- REST APIs for customer + operations apps
- MQTT command publisher
- MQTT telemetry ingest worker
- PostgreSQL (Prisma) source of truth
- Redis for rate limits and realtime support groundwork

## Run

```bash
npm install
npm run prisma:generate
npm run build
npm test
```

API:

```bash
npm run start:dev
```

Worker:

```bash
npm run start:worker
```

## Key Modules

- `src/modules/auth`
- `src/modules/customer`
- `src/modules/operations`
- `src/modules/telemetry`
- `src/modules/internal`

## Contracts

See `../docs/contracts`.

