CREATE TABLE users (
  id UUID PRIMARY KEY,
  username TEXT NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{3,32}$'),
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE auth_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE workspaces (
 id UUID PRIMARY KEY,name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 created_by UUID NOT NULL REFERENCES users(id),created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE members (
 workspace_id UUID NOT NULL REFERENCES workspaces(id),user_id UUID NOT NULL REFERENCES users(id),
 role TEXT NOT NULL CHECK(role IN ('admin','member','viewer')),PRIMARY KEY(workspace_id,user_id)
);
CREATE TABLE issues (
 id UUID PRIMARY KEY,workspace_id UUID NOT NULL REFERENCES workspaces(id),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),description TEXT NOT NULL DEFAULT '' CHECK(length(description)<=4000),
 status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','review','done')),
 priority TEXT NOT NULL DEFAULT 'P2' CHECK(priority IN ('P0','P1','P2','P3')),
 category TEXT NOT NULL DEFAULT 'improvement' CHECK(category IN ('bug','feature','documentation','improvement')),
 assignee_id UUID,created_by UUID NOT NULL REFERENCES users(id),version INTEGER NOT NULL DEFAULT 1,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,assignee_id) REFERENCES members(workspace_id,user_id)
);
CREATE INDEX issues_workspace_status ON issues(workspace_id,status,updated_at DESC,id);
CREATE TABLE suggestions (
 id UUID PRIMARY KEY,issue_id UUID NOT NULL REFERENCES issues(id),source_version INTEGER NOT NULL,
 payload JSONB NOT NULL,provider TEXT NOT NULL,model TEXT,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE audit_events (
 id BIGSERIAL PRIMARY KEY,workspace_id UUID NOT NULL REFERENCES workspaces(id),issue_id UUID REFERENCES issues(id),
 actor_id UUID NOT NULL REFERENCES users(id),event TEXT NOT NULL,details JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_workspace ON audit_events(workspace_id,id DESC);
