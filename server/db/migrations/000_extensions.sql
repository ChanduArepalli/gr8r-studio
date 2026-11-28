-- Extensions used by the schema (all ship with the official postgres:19 image).
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_bytes() for short ids
