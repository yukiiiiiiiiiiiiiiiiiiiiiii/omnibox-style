CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  origin_url TEXT NOT NULL DEFAULT '',
  default_ratio REAL NOT NULL DEFAULT 1.33,
  ratio_by_key TEXT NOT NULL DEFAULT '{}',
  ratio_by_name TEXT NOT NULL DEFAULT '[]',
  deleted_keys TEXT NOT NULL DEFAULT '[]',
  slide_keys TEXT NOT NULL DEFAULT '[]',
  site_order TEXT NOT NULL DEFAULT '[]',
  py_site TEXT,
  py_sites TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Web 上传的 .py 脚本内容直接存 D1（替代 R2，无需绑定银行卡）
CREATE TABLE IF NOT EXISTS scripts (
  source_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  content TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source_id, file_name)
);
