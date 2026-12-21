//! Serialisable IPC types and the strict validators that sit on the trust
//! boundary between renderers and the host. Mirrors `shared/protocol.ts` and
//! the sanitizers in `electron/main/index.ts`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::displays::StageOuterEdges;
use crate::ranch::{
    slice_utf16, ChecklistItem, JournalSize, RanchDocument, ANIMAL_BUBBLE_ITEMS_MAX,
    ANIMAL_ITEM_TEXT_MAX, ANIMAL_ITEMS_MAX, ANIMAL_TITLE_MAX, CHECKLIST_MAX_LEVEL,
    JOURNAL_OPACITY_DEFAULT,
};

/// Cap for grazing beasts on one overlay stage.
pub const OVERLAY_MAX_BEASTS: usize = 100;

/// Event names shared by host and renderers.
pub mod events {
    pub const OVERLAY_STATE: &str = "pen:overlay-state";
    pub const OVERLAY_REMOVED: &str = "pen:overlay-removed";
    pub const ARCHIVE_OPENED: &str = "pen:archive-opened";
    pub const ARCHIVE_PINNED: &str = "pen:archive-pinned";
    pub const ARCHIVE_CLOSED: &str = "pen:archive-closed";
    pub const ARCHIVE_EDIT_REQUEST: &str = "pen:archive-edit-request";
    pub const OVERLAY_ARCHIVE_STATE: &str = "pen:overlay-archive-state";
    pub const OVERLAY_ARCHIVE_DISMISS: &str = "pen:overlay-archive-dismiss";
    pub const OVERLAY_PINNED_ARCHIVES: &str = "pen:overlay-pinned-archives";
    pub const OVERLAY_STAGE_INFO: &str = "pen:overlay-stage-info";
    pub const OVERLAY_CARRY_STATE: &str = "pen:overlay-carry-state";
    pub const OVERLAY_CARRY_RESULT: &str = "pen:overlay-carry-result";
    pub const OVERLAY_DRAG_PREVIEW: &str = "pen:overlay-drag-preview";
    pub const OVERLAY_SOUND_STATE: &str = "pen:overlay-sound-state";
    pub const OVERLAY_CONTROL_STATE: &str = "pen:overlay-control-state";
    pub const WINDOW_VISIBILITY: &str = "pen:window-visibility";
    /// Host → pasture: persisted document changed externally. Currently unused
    /// but reserved for symmetric event wiring.
    pub const POINTER: &str = "pen:overlay-pointer";
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub document: RanchDocument,
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub saved_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpawnPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReminderView {
    pub key: String,
    pub pen_id: String,
    pub animal_id: String,
    pub at: f64,
    pub title: String,
    pub kind: String,
    pub seed: f64,
    pub temper: f64,
    pub grazing: bool,
    pub mute: bool,
    pub bubble_items: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spawn: Option<SpawnPoint>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayRemoval {
    pub pen_id: String,
    pub animal_id: String,
    pub at: f64,
    pub grazing: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AnimalArchive {
    pub animal_id: String,
    pub pen_id: String,
    pub pen_name: String,
    pub title: String,
    pub items: Vec<ChecklistItem>,
    pub kind: String,
    pub seed: f64,
    pub reminder_at: Option<f64>,
    pub temper: f64,
    pub created_at: f64,
    pub updated_at: f64,
    pub done: bool,
    pub journal_size: Option<JournalSize>,
    pub journal_opacity: f64,
    pub draft: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimalArchivePatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<ChecklistItem>>,
    /// `Some(None)` clears the reminder; the outer Option means "field present".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reminder_at: Option<Option<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub journal_size: Option<Option<JournalSize>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub journal_opacity: Option<f64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveStatePayload {
    pub animal_id: String,
    pub acked_seq: u32,
    pub archive: Option<AnimalArchive>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEditRequest {
    pub animal_id: String,
    pub seq: u32,
    pub patch: AnimalArchivePatch,
}

/// Event payload shared by the archive open/pinned/closed notices.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveNotice {
    pub animal_id: String,
}

pub type ArchiveOpenRequest = ArchiveNotice;
pub type ArchivePinNotice = ArchiveNotice;
pub type ArchiveCloseNotice = ArchiveNotice;

/// A point in screen DIP coordinates (the virtual desktop origin is 0,0).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct ScreenPoint {
    pub x: f64,
    pub y: f64,
}

/// One pinned archive on a stage. `position` is the paper centre in screen
/// coordinates when the pin came from the pasture, so the floating paper
/// appears exactly where the in-app archive was; it is absent for papers
/// pinned on the stage itself (which already know their position).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PinnedArchiveView {
    pub animal_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<ScreenPoint>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DragPreviewBeast {
    pub active: bool,
    pub animal_id: String,
    pub kind: String,
    pub seed: f64,
    pub temper: f64,
    pub done: bool,
    pub width: f64,
    pub height: f64,
    pub facing: i32,
    pub x: f64,
    pub y: f64,
    pub outside: bool,
}

impl DragPreviewBeast {
    pub fn inactive() -> Self {
        Self {
            active: false,
            animal_id: String::new(),
            kind: "cow".into(),
            seed: 0.0,
            temper: 0.0,
            done: false,
            width: 16.0,
            height: 12.0,
            facing: 1,
            x: 0.0,
            y: 0.0,
            outside: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CarriedBeastPose {
    pub key: String,
    pub kind: String,
    pub seed: f64,
    pub temper: f64,
    pub width: f64,
    pub height: f64,
    pub facing: i32,
    pub x: f64,
    pub y: f64,
    pub pointer_x: f64,
    pub pointer_y: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CarryDrop {
    pub key: String,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CarryDropResult {
    pub key: String,
    pub outcome: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayStageInfo {
    pub bounds: StageBounds,
    pub outer_edges: StageOuterEdges,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct StageBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl StageBounds {
    pub fn to_rect(&self) -> crate::displays::DisplayRect {
        crate::displays::DisplayRect {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }
}

/// Pointer state polled by the host and streamed to a stage renderer.
#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PointerSample {
    /// Global cursor position in screen DIPs (Electron's event.screenX/Y).
    pub screen_x: f64,
    pub screen_y: f64,
    /// Position in CSS pixels relative to the stage's work-area top-left.
    pub client_x: f64,
    pub client_y: f64,
    /// DOM button bitmask: 1 left, 2 right, 4 middle, 8 x-button.
    pub buttons: u32,
    pub ctrl: bool,
    /// False when the pointer is not on this stage's display.
    pub inside: bool,
}

impl PointerSample {
    pub fn inactive(screen_x: f64, screen_y: f64, buttons: u32, ctrl: bool) -> Self {
        Self {
            screen_x,
            screen_y,
            client_x: -1.0,
            client_y: -1.0,
            buttons,
            ctrl,
            inside: false,
        }
    }
}

fn is_record(value: &Value) -> Option<&serde_json::Map<String, Value>> {
    value.as_object()
}

fn as_finite(value: &Value) -> Option<f64> {
    value.as_f64().filter(|v| v.is_finite())
}

fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

pub fn read_animal_id(value: &Value) -> Option<String> {
    let item = is_record(value)?;
    let id = item.get("animalId")?.as_str()?;
    if id.is_empty() || crate::ranch::utf16_len(id) > 200 {
        return None;
    }
    Some(id.to_string())
}

pub fn read_checklist_items(value: &Value) -> Option<Vec<ChecklistItem>> {
    let array = value.as_array()?;
    if array.len() > ANIMAL_ITEMS_MAX {
        return None;
    }
    let mut items: Vec<ChecklistItem> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for entry in array {
        let item = is_record(entry)?;
        let id = item.get("id")?.as_str()?;
        if id.is_empty() || crate::ranch::utf16_len(id) > 200 {
            return None;
        }
        let text = item.get("text")?.as_str()?;
        let done = item.get("done")?.as_bool()?;
        let level = item.get("level")?.as_f64()?;
        if level.fract() != 0.0 || level < 0.0 || level > CHECKLIST_MAX_LEVEL as f64 {
            return None;
        }
        if !seen.insert(id.to_string()) {
            return None;
        }
        items.push(ChecklistItem {
            id: id.to_string(),
            text: slice_utf16(text, ANIMAL_ITEM_TEXT_MAX),
            done,
            level: level as u32,
        });
    }
    Some(items)
}

fn normalize_opacity(value: &Value) -> Option<f64> {
    let v = value.as_f64().filter(|v| v.is_finite())?;
    let raw = Some(Value::Number(serde_json::Number::from_f64(v)?));
    Some(crate::ranch::normalize_journal_opacity(raw.as_ref()))
}

pub fn read_animal_archive_patch(value: &Value) -> Option<AnimalArchivePatch> {
    let item = is_record(value)?;
    let mut patch = AnimalArchivePatch::default();
    let mut any = false;
    if let Some(title) = item.get("title") {
        let text = title.as_str()?;
        patch.title = Some(slice_utf16(text, ANIMAL_TITLE_MAX));
        any = true;
    }
    if let Some(items) = item.get("items") {
        patch.items = Some(read_checklist_items(items)?);
        any = true;
    }
    if let Some(reminder) = item.get("reminderAt") {
        if reminder.is_null() {
            patch.reminder_at = Some(None);
        } else {
            let at = as_finite(reminder)?;
            if at <= 0.0 || at > 253_402_300_799_000.0 {
                return None;
            }
            patch.reminder_at = Some(Some(js_round(at)));
        }
        any = true;
    }
    if let Some(size) = item.get("journalSize") {
        if size.is_null() {
            patch.journal_size = Some(None);
        } else {
            patch.journal_size = Some(Some(crate::ranch::normalize_journal_size(Some(size))?));
        }
        any = true;
    }
    if let Some(opacity) = item.get("journalOpacity") {
        patch.journal_opacity = Some(normalize_opacity(opacity)?);
        any = true;
    }
    if any {
        Some(patch)
    } else {
        None
    }
}

pub fn sanitize_removal(value: &Value) -> Option<OverlayRemoval> {
    let item = is_record(value)?;
    let pen_id = item.get("penId")?.as_str()?.to_string();
    let animal_id = item.get("animalId")?.as_str()?.to_string();
    let at = as_finite(item.get("at")?)?;
    let grazing = item.get("grazing")?.as_bool()?;
    Some(OverlayRemoval {
        pen_id,
        animal_id,
        at: js_round(at),
        grazing,
    })
}

pub fn sanitize_reminder_list(value: &Value) -> Vec<ReminderView> {
    let Some(array) = value.as_array() else {
        return Vec::new();
    };
    let mut views: Vec<ReminderView> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for raw in array {
        let Some(item) = is_record(raw) else {
            continue;
        };
        let Some(key) = item.get("key").and_then(Value::as_str) else {
            continue;
        };
        let Some(pen_id) = item.get("penId").and_then(Value::as_str) else {
            continue;
        };
        let Some(animal_id) = item.get("animalId").and_then(Value::as_str) else {
            continue;
        };
        let Some(at) = item.get("at").and_then(as_finite) else {
            continue;
        };
        let Some(title) = item.get("title").and_then(Value::as_str) else {
            continue;
        };
        let Some(kind) = item.get("kind").and_then(Value::as_str) else {
            continue;
        };
        if kind != "cow" && kind != "horse" {
            continue;
        }
        let Some(seed) = item.get("seed").and_then(as_finite) else {
            continue;
        };
        let Some(temper) = item.get("temper").and_then(as_finite) else {
            continue;
        };
        if !seen.insert(key.to_string()) {
            continue;
        }
        let mut bubble_items: Vec<String> = Vec::new();
        if let Some(Value::Array(list)) = item.get("bubbleItems") {
            for entry in list {
                let Some(text) = entry.as_str() else {
                    continue;
                };
                let trimmed = slice_utf16(text, ANIMAL_ITEM_TEXT_MAX).trim().to_string();
                if trimmed.is_empty() {
                    continue;
                }
                bubble_items.push(trimmed);
                if bubble_items.len() >= ANIMAL_BUBBLE_ITEMS_MAX {
                    break;
                }
            }
        }
        let mut view = ReminderView {
            key: key.to_string(),
            pen_id: pen_id.to_string(),
            animal_id: animal_id.to_string(),
            at: js_round(at),
            title: slice_utf16(title, 200),
            kind: kind.to_string(),
            seed,
            temper: clamp(temper, 0.0, 1.0),
            grazing: item.get("grazing") == Some(&Value::Bool(true)),
            mute: item.get("mute") == Some(&Value::Bool(true)),
            bubble_items,
            spawn: None,
        };
        if let Some(spawn) = item.get("spawn").and_then(is_record) {
            if let (Some(x), Some(y)) = (
                spawn.get("x").and_then(as_finite),
                spawn.get("y").and_then(as_finite),
            ) {
                view.spawn = Some(SpawnPoint { x, y });
            }
        }
        views.push(view);
    }
    // Due reminders always occupy a slot; grazing animals only fill what is
    // left. The renderer applies the same rule before hiding pasture animals.
    let mut list: Vec<ReminderView> = views
        .iter()
        .filter(|view| !view.grazing)
        .cloned()
        .collect();
    for view in views.into_iter().filter(|view| view.grazing) {
        if list.len() >= OVERLAY_MAX_BEASTS {
            break;
        }
        list.push(view);
    }
    list
}

pub fn sanitize_archive_state(value: &Value) -> Option<ArchiveStatePayload> {
    let item = is_record(value)?;
    let animal_id = item.get("animalId")?.as_str()?;
    if animal_id.is_empty() {
        return None;
    }
    let acked_seq = item.get("ackedSeq")?.as_f64()?;
    if acked_seq.fract() != 0.0 || acked_seq < 0.0 {
        return None;
    }
    let archive_value = item.get("archive")?;
    if archive_value.is_null() {
        return Some(ArchiveStatePayload {
            animal_id: animal_id.to_string(),
            acked_seq: acked_seq as u32,
            archive: None,
        });
    }
    let raw = archive_value.as_object()?;
    let items = read_checklist_items(raw.get("items")?)?;
    let raw_animal_id = raw.get("animalId")?.as_str()?;
    if raw_animal_id != animal_id {
        return None;
    }
    let pen_id = raw.get("penId")?.as_str()?.to_string();
    let pen_name = raw.get("penName")?.as_str()?;
    let title = raw.get("title")?.as_str()?;
    let kind = raw.get("kind")?.as_str()?;
    if kind != "cow" && kind != "horse" {
        return None;
    }
    let seed = as_finite(raw.get("seed")?)?;
    let reminder_at = match raw.get("reminderAt")? {
        Value::Null => None,
        other => Some(as_finite(other)?),
    };
    let temper = as_finite(raw.get("temper")?)?;
    let created_at = as_finite(raw.get("createdAt")?)?;
    let updated_at = as_finite(raw.get("updatedAt")?)?;
    let done = raw.get("done")?.as_bool()?;
    let draft = raw.get("draft")?.as_bool()?;
    let journal_size = match raw.get("journalSize") {
        None => None,
        Some(Value::Null) => None,
        Some(other) => Some(crate::ranch::normalize_journal_size(Some(other))?),
    };
    let journal_opacity = match raw.get("journalOpacity") {
        None => JOURNAL_OPACITY_DEFAULT,
        Some(other) => crate::ranch::normalize_journal_opacity(Some(other)),
    };
    Some(ArchiveStatePayload {
        animal_id: animal_id.to_string(),
        acked_seq: acked_seq as u32,
        archive: Some(AnimalArchive {
            animal_id: raw_animal_id.to_string(),
            pen_id,
            pen_name: slice_utf16(pen_name, 200),
            title: slice_utf16(title, 200),
            items,
            kind: kind.to_string(),
            seed,
            reminder_at: reminder_at.map(js_round),
            temper: clamp(temper, 0.0, 1.0),
            created_at,
            updated_at,
            done,
            journal_size,
            journal_opacity,
            draft,
        }),
    })
}

pub fn sanitize_drag_preview(value: &Value) -> Option<DragPreviewBeast> {
    let item = is_record(value)?;
    match item.get("active") {
        Some(Value::Bool(false)) => return Some(DragPreviewBeast::inactive()),
        Some(Value::Bool(true)) => {}
        _ => return None,
    }
    let animal_id = item.get("animalId")?.as_str()?;
    if animal_id.is_empty() || crate::ranch::utf16_len(animal_id) > 200 {
        return None;
    }
    let kind = item.get("kind")?.as_str()?;
    if kind != "cow" && kind != "horse" {
        return None;
    }
    let facing = item.get("facing")?.as_f64()?;
    if facing != 1.0 && facing != -1.0 {
        return None;
    }
    Some(DragPreviewBeast {
        active: true,
        animal_id: animal_id.to_string(),
        kind: kind.to_string(),
        seed: as_finite(item.get("seed")?)?,
        temper: clamp(as_finite(item.get("temper")?)?, 0.0, 1.0),
        done: item.get("done")?.as_bool()?,
        width: clamp(as_finite(item.get("width")?)?, 16.0, 2000.0),
        height: clamp(as_finite(item.get("height")?)?, 12.0, 1600.0),
        facing: facing as i32,
        x: as_finite(item.get("x")?)?,
        y: as_finite(item.get("y")?)?,
        outside: item.get("outside")?.as_bool()?,
    })
}

pub fn sanitize_carried_beast(value: &Value) -> Option<CarriedBeastPose> {
    let item = is_record(value)?;
    let key = item.get("key")?.as_str()?;
    if key.is_empty() || crate::ranch::utf16_len(key) > 200 {
        return None;
    }
    let kind = item.get("kind")?.as_str()?;
    if kind != "cow" && kind != "horse" {
        return None;
    }
    let facing = item.get("facing")?.as_f64()?;
    if facing != 1.0 && facing != -1.0 {
        return None;
    }
    Some(CarriedBeastPose {
        key: key.to_string(),
        kind: kind.to_string(),
        seed: as_finite(item.get("seed")?)?,
        temper: clamp(as_finite(item.get("temper")?)?, 0.0, 1.0),
        width: clamp(as_finite(item.get("width")?)?, 16.0, 2000.0),
        height: clamp(as_finite(item.get("height")?)?, 12.0, 1600.0),
        facing: facing as i32,
        x: as_finite(item.get("x")?)?,
        y: as_finite(item.get("y")?)?,
        pointer_x: as_finite(item.get("pointerX")?)?,
        pointer_y: as_finite(item.get("pointerY")?)?,
    })
}

pub fn sanitize_carry_drop(value: &Value) -> Option<CarryDrop> {
    let item = is_record(value)?;
    let key = item.get("key")?.as_str()?;
    if key.is_empty() || crate::ranch::utf16_len(key) > 200 {
        return None;
    }
    Some(CarryDrop {
        key: key.to_string(),
        x: as_finite(item.get("x")?)?,
        y: as_finite(item.get("y")?)?,
    })
}

pub fn read_archive_edit(value: &Value) -> Option<ArchiveEditRequest> {
    let item = is_record(value)?;
    let animal_id = read_animal_id(value)?;
    let seq = item.get("seq")?.as_f64()?;
    if seq.fract() != 0.0 || seq < 1.0 {
        return None;
    }
    let patch = read_animal_archive_patch(item.get("patch")?)?;
    Some(ArchiveEditRequest {
        animal_id,
        seq: seq as u32,
        patch,
    })
}

/// A pin request from the pasture. It optionally carries the paper's current
/// contents so the pinned copy renders on its first frame, and the paper's
/// screen centre so the floating paper appears where the in-app archive was.
pub struct PinArchiveRequest {
    pub animal_id: String,
    /// `None` means the field was absent; `Some(None)` means `archive: null`.
    pub archive: Option<Option<AnimalArchive>>,
    /// Screen-DIP centre of the in-app paper, when supplied by the pasture.
    pub position: Option<ScreenPoint>,
}

pub fn read_pin_archive(value: &Value) -> Option<PinArchiveRequest> {
    let item = is_record(value)?;
    let animal_id = read_animal_id(value)?;
    let archive = match item.get("archive") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(other) => {
            let state = sanitize_archive_state(&serde_json::json!({
                "animalId": animal_id,
                "ackedSeq": 0,
                "archive": other,
            }))?;
            Some(state.archive)
        }
    };
    // Positioning is best-effort metadata: a malformed point must not drop
    // the pin itself (the stage falls back to its centre).
    let position = match item.get("position") {
        Some(Value::Object(point)) => match (
            point.get("x").and_then(as_finite),
            point.get("y").and_then(as_finite),
        ) {
            (Some(x), Some(y)) => Some(ScreenPoint { x, y }),
            _ => None,
        },
        _ => None,
    };
    Some(PinArchiveRequest {
        animal_id,
        archive,
        position,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn passes_every_supported_patch_field() {
        let patch = read_animal_archive_patch(&json!({
            "title": "搭好围栏",
            "items": [{ "id": "item-1", "text": "量尺寸", "done": false, "level": 0 }],
            "reminderAt": 1_800_000_000_123.4,
            "journalSize": { "width": 420, "height": 380 },
            "journalOpacity": 0.33
        }))
        .unwrap();
        assert_eq!(patch.title.as_deref(), Some("搭好围栏"));
        assert_eq!(patch.items.as_ref().unwrap().len(), 1);
        assert_eq!(patch.reminder_at, Some(Some(1_800_000_000_123.0)));
        assert_eq!(
            patch.journal_size,
            Some(Some(JournalSize { width: 420.0, height: 380.0 }))
        );
        assert_eq!(patch.journal_opacity, Some(0.35));
    }

    #[test]
    fn accepts_lone_opacity_edit() {
        assert_eq!(
            read_animal_archive_patch(&json!({ "journalOpacity": 0.2 }))
                .unwrap()
                .journal_opacity,
            Some(0.2)
        );
        assert_eq!(
            read_animal_archive_patch(&json!({ "journalOpacity": 0.47 }))
                .unwrap()
                .journal_opacity,
            Some(0.45)
        );
        assert_eq!(
            read_animal_archive_patch(&json!({ "journalOpacity": 3 }))
                .unwrap()
                .journal_opacity,
            Some(1.0)
        );
    }

    #[test]
    fn rejects_malformed_and_empty_patches() {
        assert!(read_animal_archive_patch(&json!(null)).is_none());
        assert!(read_animal_archive_patch(&json!([])).is_none());
        assert!(read_animal_archive_patch(&json!({})).is_none());
        assert!(read_animal_archive_patch(&json!({ "journalOpacity": "0.5" })).is_none());
        assert!(
            read_animal_archive_patch(&json!({ "journalSize": { "width": -1, "height": 2 } }))
                .is_none()
        );
        assert!(read_animal_archive_patch(&json!({ "reminderAt": -5 })).is_none());
    }

    #[test]
    fn cleans_reminder_list_and_caps_grazing() {
        let list = sanitize_reminder_list(&json!([
            { "key": "a", "penId": "p", "animalId": "a", "at": 1.4, "title": "提醒",
              "kind": "cow", "seed": 1, "temper": 2, "grazing": true, "mute": false,
              "bubbleItems": [" 写周报 ", 3, "", "x"] },
            { "key": "a", "penId": "p", "animalId": "a", "at": 1, "title": "重复", "kind": "cow", "seed": 1, "temper": 0 },
            { "key": "bad", "penId": "p", "animalId": "a", "at": 1, "title": "x", "kind": "dog", "seed": 1, "temper": 0 }
        ]));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].at, 1.0);
        assert_eq!(list[0].temper, 1.0);
        assert_eq!(list[0].bubble_items, vec!["写周报".to_string(), "x".to_string()]);
    }

    #[test]
    fn drag_preview_accepts_inactive_and_valid_beast() {
        assert!(!sanitize_drag_preview(&json!({ "active": false })).unwrap().active);
        let preview = sanitize_drag_preview(&json!({
            "active": true, "animalId": "a", "kind": "horse", "seed": 3, "temper": 0.5,
            "done": false, "width": 5, "height": 5000, "facing": -1, "x": 10, "y": 20, "outside": true
        }))
        .unwrap();
        assert_eq!(preview.width, 16.0);
        assert_eq!(preview.height, 1600.0);
        assert_eq!(preview.facing, -1);
        assert!(sanitize_drag_preview(&json!({ "active": true, "animalId": "" })).is_none());
    }

    #[test]
    fn archive_state_requires_matching_animal_id() {
        let state = sanitize_archive_state(&json!({
            "animalId": "a1", "ackedSeq": 2, "archive": null
        }))
        .unwrap();
        assert_eq!(state.acked_seq, 2);
        assert!(state.archive.is_none());
        let valid = sanitize_archive_state(&json!({
            "animalId": "a1", "ackedSeq": 0,
            "archive": {
                "animalId": "a1", "penId": "p", "penName": "圈", "title": "牛",
                "items": [], "kind": "cow", "seed": 1, "reminderAt": null,
                "temper": 0.5, "createdAt": 1, "updatedAt": 2, "done": false,
                "journalSize": null, "journalOpacity": 0.33, "draft": false
            }
        }))
        .unwrap();
        let archive = valid.archive.unwrap();
        assert_eq!(archive.journal_opacity, 0.35);
        assert!(sanitize_archive_state(&json!({
            "animalId": "a1", "ackedSeq": 0,
            "archive": {
                "animalId": "other", "penId": "p", "penName": "圈", "title": "牛",
                "items": [], "kind": "cow", "seed": 1, "reminderAt": null,
                "temper": 0.5, "createdAt": 1, "updatedAt": 2, "done": false,
                "journalSize": null, "journalOpacity": 1, "draft": false
            }
        }))
        .is_none());
    }

    #[test]
    fn pin_archive_keeps_screen_position_and_drops_malformed_points() {
        let pin = read_pin_archive(&json!({
            "animalId": "a1",
            "position": { "x": 120.5, "y": 240 }
        }))
        .unwrap();
        assert_eq!(pin.animal_id, "a1");
        assert_eq!(pin.position, Some(ScreenPoint { x: 120.5, y: 240.0 }));
        // Position is optional metadata; a bad point never drops the pin.
        let no_point = read_pin_archive(&json!({
            "animalId": "a1",
            "position": { "x": "bad" }
        }))
        .unwrap();
        assert_eq!(no_point.position, None);
        let null_point = read_pin_archive(&json!({
            "animalId": "a1",
            "position": null
        }))
        .unwrap();
        assert_eq!(null_point.position, None);
    }
}
