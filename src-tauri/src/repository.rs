//! Persistence for the single desktop data file. Mirrors
//! `electron/main/ranchRepository.ts`: atomic temp-file replace, `.bak`
//! rotation from a valid current file only, daily snapshots, and tolerant
//! recovery.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::Value;

use crate::ranch::{
    empty_document, normalize_document, RanchDocument, RANCH_SCHEMA_VERSION,
};

const MAX_DOCUMENT_BYTES: usize = 8 * 1024 * 1024;
const BACKUP_KEEP_DAYS: i64 = 7;

pub struct Bootstrap {
    pub document: RanchDocument,
    pub warning: Option<String>,
}

pub struct RanchRepository {
    base_dir: PathBuf,
    data_path: PathBuf,
    backup_path: PathBuf,
    backup_dir: PathBuf,
    legacy_backup_path: PathBuf,
    last_document: Mutex<Option<RanchDocument>>,
    /// Serialises writes; the async `save` path only allows one writer.
    queue: Mutex<()>,
}

fn is_not_found(error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::NotFound
}

fn timestamp(date: chrono::DateTime<chrono::Local>) -> String {
    date.format("%Y%m%d").to_string()
}

fn today_stamp() -> String {
    timestamp(chrono::Local::now())
}

fn read_schema_version(raw: &str) -> Option<f64> {
    let parsed: Value = serde_json::from_str(raw).ok()?;
    let obj = parsed.as_object()?;
    obj.get("schemaVersion")?.as_f64().filter(|v| v.is_finite())
}

fn parse_document(raw: &str) -> Option<RanchDocument> {
    let parsed: Value = serde_json::from_str(raw).ok()?;
    let result = normalize_document(&parsed);
    if result.error.is_some() {
        None
    } else {
        Some(result.document)
    }
}

fn write_file_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    {
        let mut file = File::create(&tmp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all().ok();
    }
    // On Windows `rename` over an existing file fails; remove first, then
    // rename, exactly like the Electron repo does.
    let _ = fs::remove_file(path);
    match fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = fs::remove_file(&tmp);
            Err(error)
        }
    }
}

impl RanchRepository {
    pub fn new(base_dir: impl AsRef<Path>) -> Self {
        let base_dir = base_dir.as_ref().to_path_buf();
        Self {
            data_path: base_dir.join("ranch.json"),
            backup_path: base_dir.join("ranch.json.bak"),
            backup_dir: base_dir.join("backups"),
            legacy_backup_path: base_dir.join("ranch-v1-backup.json"),
            base_dir,
            last_document: Mutex::new(None),
            queue: Mutex::new(()),
        }
    }

    pub fn data_path(&self) -> &Path {
        &self.data_path
    }

    /// Read (or create, or recover) the document before the window opens.
    pub fn initialize(&self) -> Bootstrap {
        let _ = fs::create_dir_all(&self.base_dir);
        let raw = match fs::read_to_string(&self.data_path) {
            Ok(text) => Some(text),
            Err(error) if is_not_found(&error) => None,
            Err(_) => None,
        };
        let Some(raw) = raw else {
            let document = empty_document();
            let _ = self.write_document_file(&document);
            return Bootstrap { document, warning: None };
        };
        let version = read_schema_version(&raw);
        if let Some(version) = version {
            if version >= 1.0 && version < RANCH_SCHEMA_VERSION as f64 {
                let document = empty_document();
                let preserved = self.preserve_legacy_file();
                if preserved {
                    let _ = self.write_document_file(&document);
                }
                let warning = if preserved {
                    "旧版本牧场数据不再兼容，已从空牧场开始（原数据备份在 ranch-v1-backup.json）"
                } else {
                    "旧版本牧场数据不再兼容，已从空牧场开始（备份写入失败，原数据仍保留在 ranch.json）"
                };
                return Bootstrap {
                    document,
                    warning: Some(warning.to_string()),
                };
            }
        }
        if let Some(document) = parse_document(&raw) {
            return Bootstrap { document, warning: None };
        }
        // The main file is unreadable: try the previous version, then daily
        // snapshots.
        if let Some(recovered) = self.recover_from_backups() {
            self.quarantine_corrupt_file();
            let _ = self.write_document_file(&recovered);
            return Bootstrap {
                document: recovered,
                warning: Some("数据文件损坏，已从备份恢复".to_string()),
            };
        }
        self.quarantine_corrupt_file();
        let document = empty_document();
        let _ = self.write_document_file(&document);
        Bootstrap {
            document,
            warning: Some("数据文件损坏，已保留原文件并新建牧场".to_string()),
        }
    }

    fn prepare(&self, document: &RanchDocument) -> Result<RanchDocument, String> {
        let value = serde_json::to_value(document).map_err(|e| e.to_string())?;
        let result = normalize_document(&value);
        if let Some(error) = result.error {
            return Err(error);
        }
        let text = serde_json::to_string(&result.document).map_err(|e| e.to_string())?;
        if text.as_bytes().len() > MAX_DOCUMENT_BYTES {
            return Err("数据过大，无法保存".to_string());
        }
        Ok(result.document)
    }

    pub fn save(&self, document: &RanchDocument) -> Result<f64, String> {
        let normalized = self.prepare(document)?;
        {
            let mut last = self.last_document.lock().unwrap_or_else(|e| e.into_inner());
            *last = Some(normalized.clone());
        }
        let _guard = self.queue.lock().unwrap_or_else(|e| e.into_inner());
        self.write_document_file(&normalized).map_err(|e| e.to_string())?;
        Ok(crate::ranch::now_ms())
    }

    /// Validate raw JSON from the renderer the way `normalizeDocument` does
    /// in the Electron host: a malformed shape is rejected without touching
    /// the file. Returns the normalised document on success.
    pub fn prepare_value(&self, value: &Value) -> Result<RanchDocument, String> {
        let result = normalize_document(value);
        if let Some(error) = result.error {
            return Err(error);
        }
        let text = serde_json::to_string(&result.document).map_err(|e| e.to_string())?;
        if text.as_bytes().len() > MAX_DOCUMENT_BYTES {
            return Err("数据过大，无法保存".to_string());
        }
        Ok(result.document)
    }

    pub fn save_value(&self, value: &Value) -> Result<f64, String> {
        let normalized = self.prepare_value(value)?;
        {
            let mut last = self.last_document.lock().unwrap_or_else(|e| e.into_inner());
            *last = Some(normalized.clone());
        }
        let _guard = self.queue.lock().unwrap_or_else(|e| e.into_inner());
        self.write_document_file(&normalized).map_err(|e| e.to_string())?;
        Ok(crate::ranch::now_ms())
    }

    pub fn save_sync(&self, document: &RanchDocument) -> Result<(), String> {
        let normalized = self.prepare(document)?;
        {
            let mut last = self.last_document.lock().unwrap_or_else(|e| e.into_inner());
            *last = Some(normalized.clone());
        }
        self.write_document_file(&normalized).map_err(|e| e.to_string())
    }

    pub fn flush_sync(&self) {
        let last = {
            let guard = self.last_document.lock().unwrap_or_else(|e| e.into_inner());
            guard.clone()
        };
        if let Some(document) = last {
            let _guard = self.queue.lock().unwrap_or_else(|e| e.into_inner());
            let _ = self.write_document_file(&document);
        }
    }

    fn read_document_file(&self, path: &Path) -> Option<RanchDocument> {
        let raw = fs::read_to_string(path).ok()?;
        if let Some(version) = read_schema_version(&raw) {
            if version < RANCH_SCHEMA_VERSION as f64 {
                return None;
            }
        }
        parse_document(&raw)
    }

    fn preserve_legacy_file(&self) -> bool {
        if fs::copy(&self.data_path, &self.legacy_backup_path).is_ok() {
            return true;
        }
        fs::copy(&self.data_path, &self.backup_path).is_ok()
    }

    fn recover_from_backups(&self) -> Option<RanchDocument> {
        let mut candidates: Vec<RanchDocument> = Vec::new();
        if let Some(previous) = self.read_document_file(&self.backup_path) {
            candidates.push(previous);
        }
        if let Ok(entries) = fs::read_dir(&self.backup_dir) {
            let mut names: Vec<String> = entries
                .filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .filter(|name| is_daily_snapshot(name))
                .collect();
            names.sort();
            names.reverse();
            for name in names {
                if let Some(document) = self.read_document_file(&self.backup_dir.join(&name)) {
                    candidates.push(document);
                }
            }
        }
        candidates
            .iter()
            .find(|item| !item.pens.is_empty())
            .cloned()
            .or_else(|| candidates.into_iter().next())
    }

    fn quarantine_corrupt_file(&self) {
        if !self.data_path.exists() {
            return;
        }
        let target = self.base_dir.join(format!(
            "ranch.corrupt-{}.json",
            crate::ranch::now_ms() as i64
        ));
        let _ = fs::rename(&self.data_path, target);
    }

    fn write_document_file(&self, document: &RanchDocument) -> std::io::Result<()> {
        fs::create_dir_all(&self.base_dir)?;
        self.rotate_backup_safely();
        let text = serde_json::to_string_pretty(document).unwrap_or_else(|_| "{}".to_string());
        write_file_atomic(&self.data_path, &text)?;
        self.snapshot_daily(document);
        Ok(())
    }

    /// Rotate `.bak` only from a valid current file. A corrupt main file is
    /// copied aside instead, so a previous good backup is never overwritten.
    fn rotate_backup_safely(&self) {
        if !self.data_path.exists() {
            return;
        }
        let Ok(raw) = fs::read_to_string(&self.data_path) else {
            return;
        };
        if parse_document(&raw).is_some() {
            let _ = fs::copy(&self.data_path, &self.backup_path);
        } else {
            let target = self.base_dir.join(format!(
                "ranch.corrupt-{}.json",
                crate::ranch::now_ms() as i64
            ));
            let _ = fs::copy(&self.data_path, target);
        }
    }

    fn snapshot_daily(&self, document: &RanchDocument) {
        if document.pens.is_empty() {
            return;
        }
        let name = format!("ranch-{}.json", today_stamp());
        let target = self.backup_dir.join(&name);
        if target.exists() {
            return;
        }
        if fs::create_dir_all(&self.backup_dir).is_err() {
            return;
        }
        if self.data_path.exists() {
            let _ = fs::copy(&self.data_path, &target);
        }
        self.prune_daily_backups();
    }

    fn prune_daily_backups(&self) {
        let Ok(entries) = fs::read_dir(&self.backup_dir) else {
            return;
        };
        let mut names: Vec<String> = entries
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|name| is_daily_snapshot(name))
            .collect();
        names.sort();
        let keep = BACKUP_KEEP_DAYS as usize;
        if names.len() > keep {
            let stale = names.len() - keep;
            for name in &names[..stale] {
                let _ = fs::remove_file(self.backup_dir.join(name));
            }
        }
    }
}

fn is_daily_snapshot(name: &str) -> bool {
    let bytes = name.as_bytes();
    bytes.len() == 19
        && name.starts_with("ranch-")
        && name.ends_with(".json")
        && bytes[6..14].iter().all(|b| b.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ranch::Pen;
    use tempfile::TempDir;

    fn document_named(name: &str) -> RanchDocument {
        let mut document = empty_document();
        document.pens = vec![Pen {
            id: "pen-1".into(),
            name: name.into(),
            seed: 42.0,
            x: 800.0,
            y: 1200.0,
            radius: 168.0,
            animals: vec![],
            created_at: 1.0,
        }];
        document
    }

    fn pen_name(path: &Path) -> String {
        let raw = fs::read_to_string(path).unwrap_or_default();
        let value: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
        value["pens"][0]["name"]
            .as_str()
            .unwrap_or("")
            .to_string()
    }

    #[test]
    fn creates_empty_document_on_first_launch() {
        let dir = TempDir::new().unwrap();
        let repo = RanchRepository::new(dir.path());
        let boot = repo.initialize();
        assert!(boot.document.pens.is_empty());
        assert!(boot.warning.is_none());
        let raw: Value =
            serde_json::from_str(&fs::read_to_string(dir.path().join("ranch.json")).unwrap())
                .unwrap();
        assert_eq!(raw["schemaVersion"], 2);
    }

    #[test]
    fn saves_and_reloads() {
        let dir = TempDir::new().unwrap();
        let repo = RanchRepository::new(dir.path());
        repo.initialize();
        repo.save(&document_named("第一版")).unwrap();
        let boot = RanchRepository::new(dir.path()).initialize();
        assert_eq!(boot.document.pens[0].name, "第一版");
    }

    #[test]
    fn rotates_previous_version_and_daily_snapshot() {
        let dir = TempDir::new().unwrap();
        let repo = RanchRepository::new(dir.path());
        repo.initialize();
        repo.save(&document_named("第一版")).unwrap();
        repo.save(&document_named("第二版")).unwrap();
        assert_eq!(pen_name(&dir.path().join("ranch.json")), "第二版");
        assert_eq!(pen_name(&dir.path().join("ranch.json.bak")), "第一版");
        let snapshots: Vec<String> = fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|name| is_daily_snapshot(name))
            .collect();
        assert_eq!(snapshots.len(), 1);
        assert_eq!(
            pen_name(&dir.path().join("backups").join(&snapshots[0])),
            "第一版"
        );
    }

    #[test]
    fn recovers_corrupt_main_from_previous_version() {
        let dir = TempDir::new().unwrap();
        let repo = RanchRepository::new(dir.path());
        repo.initialize();
        repo.save(&document_named("第一版")).unwrap();
        repo.save(&document_named("第二版")).unwrap();
        fs::write(dir.path().join("ranch.json"), "{broken").unwrap();
        let boot = RanchRepository::new(dir.path()).initialize();
        assert_eq!(boot.document.pens[0].name, "第一版");
        assert!(boot.warning.unwrap_or_default().contains("已从备份恢复"));
        assert_eq!(pen_name(&dir.path().join("ranch.json")), "第一版");
        let quarantined = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("ranch.corrupt-"))
            .count();
        assert_eq!(quarantined, 1);
    }

    #[test]
    fn rejects_invalid_document_without_touching_file() {
        let dir = TempDir::new().unwrap();
        let repo = RanchRepository::new(dir.path());
        repo.initialize();
        let invalid = serde_json::json!({
            "schemaVersion": 2,
            "pens": "broken",
            "settings": {}
        });
        assert!(repo.save_value(&invalid).is_err());
        let boot = RanchRepository::new(dir.path()).initialize();
        assert!(boot.document.pens.is_empty());
    }

    #[test]
    fn resets_v1_ranch_and_keeps_it_in_the_backup() {
        let dir = TempDir::new().unwrap();
        let legacy = serde_json::to_string(&document_named("旧圈")).unwrap();
        let mut value: Value = serde_json::from_str(&legacy).unwrap();
        value["schemaVersion"] = serde_json::json!(1);
        fs::write(dir.path().join("ranch.json"), value.to_string()).unwrap();
        let boot = RanchRepository::new(dir.path()).initialize();
        assert!(boot.document.pens.is_empty());
        let warning = boot.warning.unwrap_or_default();
        assert!(warning.contains("旧版本"));
        assert!(warning.contains("ranch-v1-backup.json"));
        assert_eq!(pen_name(&dir.path().join("ranch-v1-backup.json")), "旧圈");
        assert_eq!(pen_name(&dir.path().join("ranch.json.bak")), "旧圈");
        assert_eq!(pen_name(&dir.path().join("ranch.json")), "");
    }

    #[test]
    fn keeps_v1_file_when_no_backup_copy_succeeds() {
        let dir = TempDir::new().unwrap();
        let mut value: Value = serde_json::to_value(document_named("旧圈")).unwrap();
        value["schemaVersion"] = serde_json::json!(1);
        fs::write(dir.path().join("ranch.json"), value.to_string()).unwrap();
        // Point both copy destinations at directories so every copy fails.
        fs::create_dir(dir.path().join("ranch-v1-backup.json")).unwrap();
        fs::create_dir(dir.path().join("ranch.json.bak")).unwrap();
        let boot = RanchRepository::new(dir.path()).initialize();
        assert!(boot.document.pens.is_empty());
        assert!(boot.warning.unwrap_or_default().contains("备份写入失败"));
        assert_eq!(pen_name(&dir.path().join("ranch.json")), "旧圈");
    }

    #[test]
    fn falls_back_to_bak_when_durable_backup_cannot_be_written() {
        let dir = TempDir::new().unwrap();
        let mut value: Value = serde_json::to_value(document_named("旧圈")).unwrap();
        value["schemaVersion"] = serde_json::json!(1);
        fs::write(dir.path().join("ranch.json"), value.to_string()).unwrap();
        fs::create_dir(dir.path().join("ranch-v1-backup.json")).unwrap();
        let boot = RanchRepository::new(dir.path()).initialize();
        assert!(boot.warning.unwrap_or_default().contains("旧版本"));
        assert_eq!(pen_name(&dir.path().join("ranch.json.bak")), "旧圈");
        assert_eq!(pen_name(&dir.path().join("ranch.json")), "");
    }

    #[test]
    fn invalid_schema_version_is_corruption_not_legacy_reset() {
        let dir = TempDir::new().unwrap();
        let mut value: Value = serde_json::to_value(document_named("坏档")).unwrap();
        value["schemaVersion"] = serde_json::json!(0);
        fs::write(dir.path().join("ranch.json"), value.to_string()).unwrap();
        let boot = RanchRepository::new(dir.path()).initialize();
        assert!(boot.document.pens.is_empty());
        assert!(boot.warning.unwrap_or_default().contains("损坏"));
        let quarantined = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("ranch.corrupt-"))
            .count();
        assert_eq!(quarantined, 1);
    }

    #[test]
    fn ignores_v1_backups_when_recovering_corrupt_main() {
        let dir = TempDir::new().unwrap();
        let mut value: Value = serde_json::to_value(document_named("旧圈")).unwrap();
        value["schemaVersion"] = serde_json::json!(1);
        fs::write(dir.path().join("ranch.json.bak"), value.to_string()).unwrap();
        fs::write(dir.path().join("ranch.json"), "{broken").unwrap();
        let boot = RanchRepository::new(dir.path()).initialize();
        assert!(boot.document.pens.is_empty());
        assert!(boot.warning.unwrap_or_default().contains("损坏"));
    }

    #[test]
    fn save_sync_writes_immediately() {
        let dir = TempDir::new().unwrap();
        let repo = RanchRepository::new(dir.path());
        repo.initialize();
        repo.save_sync(&document_named("同步写入")).unwrap();
        assert_eq!(pen_name(&dir.path().join("ranch.json")), "同步写入");
    }
}
