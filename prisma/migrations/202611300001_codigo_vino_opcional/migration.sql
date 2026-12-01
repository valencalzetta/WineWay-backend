PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
BEGIN;

CREATE TABLE "new_Vino" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bodegaId" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "precioCentavos" INTEGER NOT NULL,
    "codigoBarras" TEXT,
    "tipo" TEXT NOT NULL,
    "perfil" TEXT,
    "imagenUrl" TEXT,
    "codigoDePrueba" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "Vino_bodegaId_fkey" FOREIGN KEY ("bodegaId") REFERENCES "Bodega" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK ("precioCentavos" >= 0)
);

INSERT INTO "new_Vino" ("id", "bodegaId", "nombre", "descripcion", "precioCentavos", "codigoBarras", "tipo", "perfil", "imagenUrl")
SELECT "id", "bodegaId", "nombre", "descripcion", "precioCentavos",
       CASE WHEN "codigoDePrueba" THEN NULL ELSE "codigoBarras" END,
       "tipo", "perfil", "imagenUrl"
FROM "Vino";

DROP TABLE "Vino";
ALTER TABLE "new_Vino" RENAME TO "Vino";
CREATE UNIQUE INDEX "Vino_codigoBarras_key" ON "Vino"("codigoBarras");
CREATE INDEX "Vino_bodegaId_idx" ON "Vino"("bodegaId");

COMMIT;
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
