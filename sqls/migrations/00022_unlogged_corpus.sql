-- The corpus is derived from contents/ and the embedding sidecars: a crash can
-- truncate it and a re-import rebuilds it. Leaving it logged wrote WAL for every
-- imported chunk and for every HNSW and BM25 index update. The application data
-- (users, tokens, sessions, audit log) stays logged.
--
-- Convert the referencing table first: a permanent table cannot reference an
-- unlogged one, so content_chunks must become unlogged before its parent.
ALTER TABLE content_chunks SET UNLOGGED;
ALTER TABLE hierarchical_content_nodes SET UNLOGGED;
ALTER TABLE query_embedding_cache SET UNLOGGED;
