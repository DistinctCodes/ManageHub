# Migrations

Each migration needs a unique timestamp prefix; CI runs
`npm run check:migrations`.

Two pairs share a timestamp (`1790006000000`, `1790007000000`). They are kept
as they are: TypeORM records migrations by name, so renaming one would make
databases that already ran it run it again. Each pair touches different tables
(payments / wallet link challenges, admin action logs / users), so their
relative order does not matter. `migration:revert` undoes whichever of a pair
ran last, as recorded in the `migrations` table.
