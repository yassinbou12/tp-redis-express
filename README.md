# TP Redis — Express, MongoDB et Redis

API REST de gestion des produits DummyJSON avec pagination et cache Redis. TP du cours Node.js / ExpressJS.

## Architecture

- DummyJSON : source initiale des produits.
- MongoDB : stockage permanent des produits dans `tp_redis.products`.
- Redis : cache des réponses de `/products` pendant 60 secondes.
- Express : API HTTP et coordination des trois services.

## Installation

Prérequis : Node.js 20+, npm, MongoDB et Redis en fonctionnement. Par défaut MongoDB écoute sur `127.0.0.1:27017`, Redis sur `127.0.0.1:6379`.

```bash
npm install
npm start
```

Si Redis fonctionne déjà dans Docker, conserver ce conteneur. Pour démarrer des serveurs locaux avec Docker (uniquement s'ils ne sont pas déjà disponibles) :

```bash
docker run -d --name redis -p 127.0.0.1:6379:6379 redis
docker run -d --name mongo-tp -p 127.0.0.1:27017:27017 -v tp-mongo:/data/db mongo:8
```

Variables d'environnement facultatives : `PORT` (3000), `MONGO_URL` (`mongodb://127.0.0.1:27017`), `REDIS_URL` (`redis://127.0.0.1:6379`).

## Endpoints

| Méthode | URL | Description |
|---|---|---|
| GET | `/seed/products` | Importe tous les produits absents depuis DummyJSON, sans doublons |
| GET | `/products?limit=10&skip=0` | Récupère les produits de MongoDB ou du cache Redis |

L'import utilise `?limit=0` sur DummyJSON pour récupérer tous les produits, et MongoDB `upsert` avec `$setOnInsert` pour ne pas modifier les produits déjà présents. Un index unique sur `id` empêche les doublons. Un nouvel import qui insère des produits invalide les pages en cache.

La pagination utilise `limit` (10 par défaut, 0 pour tous les résultats restants, maximum 1000) et `skip` (0 par défaut). Le tri par identifiant rend les pages stables.

## Démonstration

Ouvrir les URL suivantes dans le navigateur ou Postman :

1. http://localhost:3000/seed/products — initialisation de MongoDB.
2. Refaire le seed : `inserted` doit être égal à 0 si aucun nouveau produit n'est disponible.
3. http://localhost:3000/products?limit=5&skip=0 — `cache: MISS` à la première requête si la clé est absente.
4. Refaire la même requête dans les 60 secondes — `cache: HIT`.
5. http://localhost:3000/products?limit=5&skip=5 — nouvelle URL, nouvelle clé de cache.
6. Attendre l'expiration ou supprimer la clé : la prochaine requête est un MISS.

Exemple schématique de réponse (produits et total fictifs, durée illustrative) :

```json
{
  "products": [{"id": 1, "title": "Example"}],
  "total": 100,
  "limit": 1,
  "skip": 0,
  "cache": "MISS",
  "duration": 4.231
}
```

`duration` est mesurée en millisecondes pour chaque requête, depuis l'entrée dans le handler jusqu'à la préparation de la réponse, hors transfert HTTP. Elle n'est jamais mise en cache.

## Vérifier Redis

```redis
SCAN 0 MATCH tp-redis:/products*
TTL "tp-redis:/products?limit=5&skip=0"
GET "tp-redis:/products?limit=5&skip=0"
DEL "tp-redis:/products?limit=5&skip=0"
```

Chaque URL complète (`req.originalUrl`) possède sa propre clé ; le préfixe isole les clés du TP. Les réponses sont sérialisées avec `JSON.stringify` et désérialisées avec `JSON.parse`.

## Références

- https://dummyjson.com/docs/products
- https://redis.io/docs/latest/develop/clients/node-redis/
- https://www.mongodb.com/docs/drivers/node/current/crud/bulk-write/

Projet pédagogique local : l'endpoint de seed n'est pas protégé et ne doit pas être exposé tel quel en production.
