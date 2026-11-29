import { openDB, type IDBPDatabase } from "idb";
import { IPtdDBSchemaV1, IPtdDBSchema, IPtdDBSchemaV2 } from "@/shared/types.ts";

export function openPtdDatabase(name: string) {
  return openDB<IPtdDBSchema>(name, 4, {
    upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const dbV1 = db as unknown as IDBPDatabase<IPtdDBSchemaV1>;
        dbV1.createObjectStore("social_information");
      }
      if (oldVersion < 2) {
        const dbV2 = db as unknown as IDBPDatabase<IPtdDBSchemaV2>;
        dbV2.createObjectStore("download_history", { keyPath: "id", autoIncrement: true });
      }
      if (oldVersion < 3) {
        db.createObjectStore("favicon");
      }
      if (oldVersion < 4) {
        tx.objectStore("download_history").createIndex("byTime", ["downloadAt", "id"]);
        const history = db.createObjectStore("web_download_history", { keyPath: "id" });
        history.createIndex("byTime", ["downloadAt", "id"]);
        history.createIndex("byOperation", "operation", { unique: true });
      }
    },
  });
}

export const ptdIndexDb = openPtdDatabase("ptd");
