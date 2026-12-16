import express from "express";
import { createClient } from "redis";
import { MongoClient } from "mongodb";
import { performance } from "node:perf_hooks";

const app = express();
const PORT = process.env.PORT || 3000;
const CACHE_TTL = 60;
const URL = "https://dummyjson.com/products?limit=0";

const redis = createClient({ url: process.env.REDIS_URL || "redis://127.0.0.1:6379" });
redis.on("error", error => console.error("Redis :", error));
const mongo = new MongoClient(process.env.MONGO_URL || "mongodb://127.0.0.1:27017");

await mongo.connect();
await redis.connect();
const products = mongo.db("tp_redis").collection("products");
// Un identifiant DummyJSON ne peut être inséré qu'une fois.
await products.createIndex({ id: 1 }, { unique: true });

const cachePrefix = "tp-redis:";

// GET /seed/products : importer tous les produits absents.
app.get("/seed/products", async (req, res) => {
    try {
        const response = await fetch(URL, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`DummyJSON : HTTP ${response.status}`);
        const data = await response.json();
        if (!Array.isArray(data.products)) throw new Error("Réponse DummyJSON invalide");

        const operations = data.products.map(product => ({
            updateOne: {
                filter: { id: product.id },
                update: { $setOnInsert: product },
                upsert: true
            }
        }));
        const inserted = operations.length ? (await products.bulkWrite(operations)).upsertedCount : 0;

        // Invalider les pages mises en cache si de nouveaux produits sont ajoutés.
        if (inserted > 0) {
            for await (const key of redis.scanIterator({ MATCH: `${cachePrefix}/products*` })) {
                await redis.del(key);
            }
        }
        res.json({ message: "Import terminé", received: data.products.length, inserted, existing: data.products.length - inserted });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Erreur lors de l'import" });
    }
});

// GET /products?limit=10&skip=0 : cache basé sur l'URL complète.
app.get("/products", async (req, res) => {
    const start = performance.now();
    const duration = () => Number((performance.now() - start).toFixed(3));
    try {
        const rawLimit = req.query.limit ?? "10";
        const rawSkip = req.query.skip ?? "0";
        const valid = value => typeof value === "string" && /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
        if (!valid(rawLimit) || !valid(rawSkip) || Number(rawLimit) > 1000) {
            return res.status(400).json({ message: "limit (0 à 1000) et skip doivent être des entiers positifs ou nuls" });
        }
        const limit = Number(rawLimit);
        const skip = Number(rawSkip);
        const key = cachePrefix + req.originalUrl;
        const cached = await redis.get(key);

        if (cached !== null) {
            return res.json({ ...JSON.parse(cached), cache: "HIT", duration: duration() });
        }

        // Tri stable par id avant la pagination. limit=0 signifie sans limite.
        const cursor = products.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).skip(skip);
        if (limit > 0) cursor.limit(limit);
        const [items, total] = await Promise.all([cursor.toArray(), products.countDocuments()]);
        const result = { products: items, total, limit, skip };

        // Ne pas stocker cache/duration : ils sont recalculés à chaque requête.
        await redis.setEx(key, CACHE_TTL, JSON.stringify(result));
        res.json({ ...result, cache: "MISS", duration: duration() });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Erreur serveur" });
    }
});

app.listen(PORT, () => console.log(`API : http://localhost:${PORT}`));
