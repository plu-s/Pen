//! Domain model shared with the renderer, plus the forgiving load-time
//! normalisation that mirrors `shared/ranch.ts` field for field.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const WORLD_WIDTH: f64 = 3600.0;
pub const WORLD_HEIGHT: f64 = 2400.0;
pub const DEFAULT_PEN_RADIUS: f64 = 168.0;
pub const MAX_PEN_RADIUS: f64 = 460.0;
pub const ANIMAL_TITLE_MAX: usize = 200;
pub const ANIMAL_ITEM_TEXT_MAX: usize = 500;
pub const ANIMAL_ITEMS_MAX: usize = 500;
pub const ANIMAL_BUBBLE_ITEMS_MAX: usize = 32;
pub const CHECKLIST_MAX_LEVEL: u32 = 2;
pub const JOURNAL_OPACITY_MIN: f64 = 0.2;
pub const JOURNAL_OPACITY_MAX: f64 = 1.0;
pub const JOURNAL_OPACITY_STEP: f64 = 0.05;
pub const JOURNAL_OPACITY_DEFAULT: f64 = 1.0;
pub const RANCH_SCHEMA_VERSION: u32 = 2;
const MAX_REMINDER_AT: f64 = 253_402_300_799_000.0;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub level: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct JournalSize {
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Animal {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub items: Vec<ChecklistItem>,
    pub temper: f64,
    pub reminder_at: Option<f64>,
    pub journal_size: Option<JournalSize>,
    pub journal_opacity: f64,
    pub seed: f64,
    pub created_at: f64,
    pub updated_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Pen {
    pub id: String,
    pub name: String,
    pub seed: f64,
    pub x: f64,
    pub y: f64,
    pub radius: f64,
    pub animals: Vec<Animal>,
    pub created_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RanchSettings {
    pub sound_enabled: bool,
    pub onboarding_done: bool,
    pub last_seen_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RanchDocument {
    pub schema_version: u32,
    pub updated_at: String,
    pub pens: Vec<Pen>,
    pub settings: RanchSettings,
}

pub fn now_ms() -> f64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

fn iso_now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

fn numeric(value: Option<&Value>, fallback: f64) -> f64 {
    match value {
        Some(Value::Number(n)) => n.as_f64().filter(|v| v.is_finite()).unwrap_or(fallback),
        _ => fallback,
    }
}

fn fallback_seed(index: usize) -> f64 {
    // (index * 2654435761) >>> 0, computed in u32 arithmetic.
    let product = (index as u32).wrapping_mul(2_654_435_761);
    product as f64
}

/// JS `String.prototype.slice(0, max)` counts UTF-16 code units; mirror that so
/// strings that cross the boundary truncate identically.
pub fn slice_utf16(text: &str, max_units: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    if units.len() <= max_units {
        return text.to_string();
    }
    String::from_utf16_lossy(&units[..max_units])
}

pub fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// JS `Math.round` rounds half toward +infinity.
fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

pub fn normalize_journal_opacity(raw: Option<&Value>) -> f64 {
    let Some(Value::Number(n)) = raw else {
        return JOURNAL_OPACITY_DEFAULT;
    };
    let Some(v) = n.as_f64().filter(|v| v.is_finite()) else {
        return JOURNAL_OPACITY_DEFAULT;
    };
    let clamped = v.max(JOURNAL_OPACITY_MIN).min(JOURNAL_OPACITY_MAX);
    let snapped = js_round(clamped / JOURNAL_OPACITY_STEP) * JOURNAL_OPACITY_STEP;
    let rounded = js_round(snapped * 100.0) / 100.0;
    rounded
        .max(JOURNAL_OPACITY_MIN)
        .min(JOURNAL_OPACITY_MAX)
}

pub fn normalize_journal_size(raw: Option<&Value>) -> Option<JournalSize> {
    let Some(Value::Object(obj)) = raw else {
        return None;
    };
    let width = match obj.get("width") {
        Some(Value::Number(n)) => n.as_f64().filter(|v| v.is_finite()),
        _ => None,
    };
    let height = match obj.get("height") {
        Some(Value::Number(n)) => n.as_f64().filter(|v| v.is_finite()),
        _ => None,
    };
    let (Some(width), Some(height)) = (width, height) else {
        return None;
    };
    if width <= 0.0 || height <= 0.0 {
        return None;
    }
    Some(JournalSize { width, height })
}

fn normalize_reminder_at(raw: Option<&Value>) -> Option<f64> {
    let Some(Value::Number(n)) = raw else {
        return None;
    };
    let value = n.as_f64().filter(|v| v.is_finite())?;
    if value <= 0.0 || value > MAX_REMINDER_AT {
        return None;
    }
    Some(js_round(value))
}

pub fn normalize_checklist_items(raw: Option<&Value>) -> Vec<ChecklistItem> {
    let Some(Value::Array(entries)) = raw else {
        return Vec::new();
    };
    let mut items: Vec<ChecklistItem> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (index, entry) in entries.iter().enumerate() {
        if items.len() >= ANIMAL_ITEMS_MAX {
            break;
        }
        let Some(Value::Object(source)) = Some(entry) else {
            continue;
        };
        let mut id = match source.get("id") {
            Some(Value::String(s)) if !s.is_empty() => slice_utf16(s, 200),
            _ => format!("item-{index}"),
        };
        let mut disambiguator = 1usize;
        while seen.contains(&id) || utf16_len(&id) > 200 {
            let suffix = format!("-{index}-{disambiguator}");
            let suffix_len = utf16_len(&suffix);
            let keep = 200usize.saturating_sub(suffix_len);
            id = format!("{}{}", slice_utf16(&id, keep), suffix);
            disambiguator += 1;
        }
        let text = match source.get("text") {
            Some(Value::String(s)) => slice_utf16(s, ANIMAL_ITEM_TEXT_MAX),
            _ => String::new(),
        };
        let level = numeric(source.get("level"), 0.0)
            .trunc()
            .max(0.0)
            .min(CHECKLIST_MAX_LEVEL as f64) as u32;
        let done = source.get("done") == Some(&Value::Bool(true)) && text.trim() != "";
        seen.insert(id.clone());
        items.push(ChecklistItem {
            id,
            text,
            done,
            level,
        });
    }
    // Keep the hierarchy well-formed: the first row is top level and a row can
    // only be one level deeper than the row before it.
    let mut previous_level = 0u32;
    for (index, item) in items.iter_mut().enumerate() {
        if index == 0 {
            item.level = 0;
        } else {
            item.level = item.level.min(previous_level + 1);
        }
        previous_level = item.level;
    }
    items
}

fn normalize_animal(raw: &Value, index: usize, now: f64) -> Option<Animal> {
    let Value::Object(source) = raw else {
        return None;
    };
    let id = match source.get("id") {
        Some(Value::String(s)) => s.clone(),
        _ => return None,
    };
    let title = match source.get("title") {
        Some(Value::String(s)) => s.clone(),
        _ => return None,
    };
    let kind = if source.get("kind") == Some(&Value::String("horse".into())) {
        "horse".to_string()
    } else {
        "cow".to_string()
    };
    let created_at = numeric(source.get("createdAt"), now);
    Some(Animal {
        id,
        kind,
        title: slice_utf16(&title, ANIMAL_TITLE_MAX),
        items: normalize_checklist_items(source.get("items")),
        temper: clamp(numeric(source.get("temper"), 0.0), 0.0, 1.0),
        reminder_at: normalize_reminder_at(source.get("reminderAt")),
        journal_size: normalize_journal_size(source.get("journalSize")),
        journal_opacity: normalize_journal_opacity(source.get("journalOpacity")),
        seed: numeric(source.get("seed"), fallback_seed(index + 1)),
        created_at,
        updated_at: numeric(source.get("updatedAt"), created_at),
    })
}

fn normalize_pen(raw: &Value, index: usize, now: f64) -> Option<Pen> {
    let Value::Object(source) = raw else {
        return None;
    };
    let id = match source.get("id") {
        Some(Value::String(s)) => s.clone(),
        _ => return None,
    };
    let name = match source.get("name") {
        Some(Value::String(s)) => s.clone(),
        _ => return None,
    };
    let mut animals: Vec<Animal> = Vec::new();
    if let Some(Value::Array(list)) = source.get("animals") {
        for (animal_index, item) in list.iter().enumerate() {
            if let Some(animal) = normalize_animal(item, animal_index, now) {
                animals.push(animal);
            }
        }
    }
    let radius = clamp(
        numeric(source.get("radius"), DEFAULT_PEN_RADIUS),
        70.0,
        MAX_PEN_RADIUS,
    );
    let name = if name.is_empty() {
        "牛马圈".to_string()
    } else {
        name
    };
    let fi = index as f64;
    Some(Pen {
        id,
        name,
        seed: numeric(source.get("seed"), fallback_seed(index + 1)),
        x: numeric(
            source.get("x"),
            WORLD_WIDTH / 2.0 + (fi * 1.7).cos() * 320.0,
        ),
        y: numeric(
            source.get("y"),
            WORLD_HEIGHT / 2.0 + (fi * 1.7).sin() * 220.0,
        ),
        radius,
        animals,
        created_at: numeric(source.get("createdAt"), now),
    })
}

fn normalize_settings(raw: Option<&Value>) -> RanchSettings {
    let source = match raw {
        Some(Value::Object(obj)) => Some(obj),
        _ => None,
    };
    let sound_enabled = !matches!(source.and_then(|o| o.get("soundEnabled")), Some(Value::Bool(false)));
    let onboarding_done = matches!(
        source.and_then(|o| o.get("onboardingDone")),
        Some(Value::Bool(true))
    );
    let last_seen_version = match source.and_then(|o| o.get("lastSeenVersion")) {
        Some(Value::String(s)) if !s.is_empty() => Some(slice_utf16(s, 40)),
        _ => None,
    };
    RanchSettings {
        sound_enabled,
        onboarding_done,
        last_seen_version,
    }
}

pub fn empty_document() -> RanchDocument {
    RanchDocument {
        schema_version: RANCH_SCHEMA_VERSION,
        updated_at: iso_now(),
        pens: Vec::new(),
        settings: RanchSettings {
            sound_enabled: true,
            onboarding_done: false,
            last_seen_version: None,
        },
    }
}

pub struct NormalizeResult {
    pub document: RanchDocument,
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

fn reject(message: &str) -> NormalizeResult {
    NormalizeResult {
        document: empty_document(),
        warnings: Vec::new(),
        error: Some(message.to_string()),
    }
}

/// Validate and normalise a document read from disk. Mirrors
/// `normalizeDocument` in `shared/ranch.ts`.
pub fn normalize_document(raw: &Value) -> NormalizeResult {
    let now = now_ms();
    let Value::Object(source) = raw else {
        return reject("数据文件格式无效");
    };
    let version = numeric(source.get("schemaVersion"), f64::NAN);
    if !version.is_finite() || version < 1.0 {
        return reject("数据文件版本无效");
    }
    if version > RANCH_SCHEMA_VERSION as f64 {
        return NormalizeResult {
            document: empty_document(),
            warnings: Vec::new(),
            error: Some("数据文件来自更新版本，暂不支持".to_string()),
        };
    }
    if (version as u32) < RANCH_SCHEMA_VERSION {
        return NormalizeResult {
            document: empty_document(),
            warnings: vec!["旧版本牧场数据不再兼容，已从空牧场开始".to_string()],
            error: None,
        };
    }
    let Some(Value::Array(pen_list)) = source.get("pens") else {
        return reject("数据文件缺少牛马圈");
    };
    let mut warnings: Vec<String> = Vec::new();
    let mut pens: Vec<Pen> = Vec::new();
    for (index, item) in pen_list.iter().enumerate() {
        match normalize_pen(item, index, now) {
            Some(pen) => pens.push(pen),
            None => warnings.push("有 1 个牛马圈数据损坏，已跳过".to_string()),
        }
    }
    let mut settings = normalize_settings(source.get("settings"));
    let settings_object = source.get("settings").and_then(|v| v.as_object());
    let has_onboarding_flag = settings_object
        .map(|obj| obj.contains_key("onboardingDone"))
        .unwrap_or(false);
    if !has_onboarding_flag && !pens.is_empty() {
        settings.onboarding_done = true;
    }
    let updated_at = match source.get("updatedAt") {
        Some(Value::String(s)) => s.clone(),
        _ => iso_now(),
    };
    NormalizeResult {
        document: RanchDocument {
            schema_version: RANCH_SCHEMA_VERSION,
            updated_at,
            pens,
            settings,
        },
        warnings,
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn item(id: &str, text: &str, done: bool, level: u32) -> Value {
        json!({ "id": id, "text": text, "done": done, "level": level })
    }

    #[test]
    fn normalizes_opacity_bounds_and_steps() {
        assert_eq!(normalize_journal_opacity(None), 1.0);
        assert_eq!(normalize_journal_opacity(Some(&json!(null))), 1.0);
        assert_eq!(normalize_journal_opacity(Some(&json!("0.5"))), 1.0);
        assert_eq!(normalize_journal_opacity(Some(&json!(0.05))), 0.2);
        assert_eq!(normalize_journal_opacity(Some(&json!(0.33))), 0.35);
        assert_eq!(normalize_journal_opacity(Some(&json!(0.47))), 0.45);
        assert_eq!(normalize_journal_opacity(Some(&json!(3))), 1.0);
    }

    #[test]
    fn empty_document_has_schema_v2_and_defaults() {
        let doc = empty_document();
        assert_eq!(doc.schema_version, 2);
        assert!(doc.pens.is_empty());
        assert!(doc.settings.sound_enabled);
        assert!(!doc.settings.onboarding_done);
        assert!(doc.settings.last_seen_version.is_none());
    }

    #[test]
    fn round_trips_valid_v2_document() {
        let doc = json!({
            "schemaVersion": 2,
            "updatedAt": "2026-12-02T00:00:00.000Z",
            "pens": [{
                "id": "pen-1",
                "name": "测试圈",
                "seed": 42,
                "x": 800,
                "y": 1200,
                "radius": 168,
                "animals": [{
                    "id": "animal-1",
                    "kind": "cow",
                    "title": "测试牛",
                    "items": [
                        item("item-a", "买番茄苗", false, 0),
                        item("item-b", "搭豆角架", true, 1),
                    ],
                    "temper": 0.2,
                    "reminderAt": null,
                    "journalSize": null,
                    "journalOpacity": 1,
                    "seed": 7,
                    "createdAt": 1,
                    "updatedAt": 2
                }],
                "createdAt": 1
            }],
            "settings": {
                "soundEnabled": true,
                "onboardingDone": false,
                "lastSeenVersion": null
            }
        });
        let result = normalize_document(&doc);
        assert!(result.error.is_none());
        assert_eq!(result.document.pens.len(), 1);
        let animal = &result.document.pens[0].animals[0];
        assert_eq!(animal.items.len(), 2);
        assert_eq!(animal.title, "测试牛");
    }

    #[test]
    fn normalizes_item_ids_and_hierarchy() {
        let raw = json!({
            "schemaVersion": 2,
            "updatedAt": "2026-12-02T00:00:00.000Z",
            "pens": [{
                "id": "pen-1",
                "name": "圈",
                "seed": 1,
                "x": 1,
                "y": 2,
                "radius": 9999,
                "createdAt": 1,
                "animals": [{
                    "id": "animal-1",
                    "kind": "horse",
                    "title": "马",
                    "createdAt": 1,
                    "items": [
                        item("same", "甲", true, 2),
                        item("same", "乙", true, 2),
                        json!({ "text": "丙", "done": false, "level": 9 }),
                        item("", "丁", true, 0),
                        json!({ "id": "long", "text": "x".repeat(ANIMAL_ITEM_TEXT_MAX + 80), "done": true, "level": 1 }),
                        "bad"
                    ]
                }]
            }],
            "settings": {}
        });
        let result = normalize_document(&raw);
        assert!(result.error.is_none());
        let pen = &result.document.pens[0];
        assert_eq!(pen.radius, 460.0);
        let items = &pen.animals[0].items;
        assert_eq!(items.len(), 5);
        assert_eq!(items[0].level, 0);
        assert_eq!(items[1].level, 1);
        // A duplicate id is disambiguated inside the 200-char budget.
        assert_ne!(items[0].id, items[1].id);
        assert_eq!(items[4].text.encode_utf16().count(), ANIMAL_ITEM_TEXT_MAX);
    }

    #[test]
    fn resets_a_v1_document_to_empty() {
        let raw = json!({ "schemaVersion": 1, "updatedAt": "x", "pens": [], "settings": {} });
        let result = normalize_document(&raw);
        assert!(result.error.is_none());
        assert!(result.document.pens.is_empty());
        assert_eq!(
            result.warnings,
            vec!["旧版本牧场数据不再兼容，已从空牧场开始"]
        );
    }

    #[test]
    fn rejects_newer_schema_and_bad_shapes() {
        let newer = json!({ "schemaVersion": 3, "pens": [] });
        assert_eq!(
            normalize_document(&newer).error.as_deref(),
            Some("数据文件来自更新版本，暂不支持")
        );
        let non_object = json!([]);
        assert_eq!(
            normalize_document(&non_object).error.as_deref(),
            Some("数据文件格式无效")
        );
        let no_pens = json!({ "schemaVersion": 2 });
        assert_eq!(
            normalize_document(&no_pens).error.as_deref(),
            Some("数据文件缺少牛马圈")
        );
    }

    #[test]
    fn keeps_each_animal_size_and_opacity_independently() {
        let raw = json!({
            "schemaVersion": 2,
            "pens": [{
                "id": "pen-1",
                "name": "圈",
                "animals": [
                    { "id": "a1", "title": "甲", "journalSize": { "width": 555, "height": 666 }, "journalOpacity": 0.65 },
                    { "id": "a2", "title": "乙", "journalSize": { "width": -10, "height": 20 }, "journalOpacity": 0.33 }
                ]
            }],
            "settings": {}
        });
        let result = normalize_document(&raw);
        let animals = &result.document.pens[0].animals;
        assert_eq!(
            animals[0].journal_size,
            Some(JournalSize { width: 555.0, height: 666.0 })
        );
        assert_eq!(animals[1].journal_size, None);
        assert_eq!(animals[0].journal_opacity, 0.65);
        assert_eq!(animals[1].journal_opacity, 0.35);
    }

    #[test]
    fn keeps_guide_available_for_empty_v2_pasture() {
        let raw = json!({ "schemaVersion": 2, "pens": [], "settings": {} });
        let result = normalize_document(&raw);
        assert!(!result.document.settings.onboarding_done);
    }

    #[test]
    fn marks_existing_pastures_as_onboarded_when_flag_missing() {
        let raw = json!({
            "schemaVersion": 2,
            "pens": [{ "id": "p", "name": "圈", "animals": [] }],
            "settings": {}
        });
        let result = normalize_document(&raw);
        assert!(result.document.settings.onboarding_done);
    }

    #[test]
    fn truncates_long_utf16_strings_like_js_slice() {
        let text = "😀".repeat(120);
        let sliced = slice_utf16(&text, 200);
        // Each emoji is 2 UTF-16 code units: 100 whole emoji = 200 units.
        assert_eq!(sliced.chars().count(), 100);
        assert_eq!(sliced.encode_utf16().count(), 200);
    }
}
