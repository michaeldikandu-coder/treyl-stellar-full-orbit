export PATH := $(CURDIR)/.tools/go/bin:$(CURDIR)/.tools/pnpm/node_modules/.bin:$(PATH)
export GOMODCACHE := $(CURDIR)/.tools/modules
export GOCACHE := $(CURDIR)/.tools/go-cache
.PHONY: install web api test review db build
install:
	pnpm install --frozen-lockfile
	go -C apps/api mod download
web:
	pnpm dev
api:
	go -C apps/api run -buildvcs=false .
test:
	pnpm test
	go -C apps/api test ./...
build:
	pnpm build
review:
	node tests/review.ts
db:
	docker compose -f infra/compose.yaml up -d

.PHONY: api-live
api-live:
	go -C apps/api build -buildvcs=false -o ../../.tools/treyl-card-api .
	node infra/api.ts

.PHONY: migrate
migrate:
	go -C apps/api run -buildvcs=false . migrate
