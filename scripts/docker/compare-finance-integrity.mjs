import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
try {
  if (process.argv.length !== 4) throw new Error("Arguments");
  const before = JSON.parse(readFileSync(process.argv[2], "utf8")), after = JSON.parse(readFileSync(process.argv[3], "utf8"));
  if (!before.tables || !after.tables || !before.finance || !after.finance || Object.keys(before.tables).length !== 24) throw new Error("Format");
  const mismatches = Object.keys(before.tables).filter(name => !isDeepStrictEqual(before.tables[name], after.tables[name]));
  if (mismatches.length || !isDeepStrictEqual(before.finance, after.finance)) throw new Error("Intégrité");
  for (const migration of before.migrations) if (!after.migrations.some(row => row.migration_name === migration.migration_name && row.checksum === migration.checksum)) throw new Error("Migrations historiques");
  console.log("Intégrité vérifiée : 24 tables existantes, toutes les valeurs/relations et les soldes financiers sont identiques; migrations historiques inchangées.");
} catch {
  console.error("Comparaison refusée ou différence détectée. Arrêtez le déploiement et inspectez les deux rapports privés; aucune donnée n’a été modifiée par ce contrôle.");
  process.exitCode = 1;
}
