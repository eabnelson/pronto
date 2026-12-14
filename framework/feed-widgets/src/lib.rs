//! The server's interactive widget vocabulary, independent of presentation.
#![forbid(unsafe_code)]

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use zo_model::{null_default, parse_iso_ms};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalDecision {
    /// "approved" or "declined".
    pub value: String,
    pub by: Participant,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormResponse {
    pub principal_id: String,
    pub name: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub answers: BTreeMap<String, String>,
}

/// A poll, list, event, approval, find-a-time or set of questions, as the reader sees it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Widget {
    pub artifact_id: String,
    #[serde(default, deserialize_with = "null_default")]
    pub version_id: String,
    #[serde(default)]
    pub viewer_principal_id: Option<String>,
    pub definition: WidgetDefinition,
    #[serde(default, deserialize_with = "null_default")]
    pub can_participate: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub can_edit: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub can_add: bool,
    #[serde(default, deserialize_with = "null_default")]
    pub can_decide: bool,
    /// The reader's own answer, shaped by the widget's type.
    #[serde(default)]
    pub own_response: serde_json::Value,
    /// Multiple picks (multi-select poll or find-a-time).
    #[serde(default, deserialize_with = "null_default")]
    pub own_responses: Vec<String>,
    /// Answers per choice or item (`None` when hidden until voting).
    #[serde(default)]
    pub counts: Option<BTreeMap<String, u32>>,
    #[serde(default, deserialize_with = "null_default")]
    pub response_count: u32,
    #[serde(default, deserialize_with = "null_default")]
    pub participants: Vec<Participant>,
    /// Checklist ticks.
    #[serde(default, deserialize_with = "null_default")]
    pub completed: BTreeMap<String, bool>,
    #[serde(default, deserialize_with = "null_default")]
    pub completed_by: BTreeMap<String, Participant>,
    /// Approval state.
    #[serde(default, deserialize_with = "null_default")]
    pub approvers: Vec<Participant>,
    #[serde(default)]
    pub decision: Option<ApprovalDecision>,
    /// Form state.
    #[serde(default, deserialize_with = "null_default")]
    pub own_answers: BTreeMap<String, String>,
    #[serde(default)]
    pub responses: Option<Vec<FormResponse>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Participant {
    pub principal_id: String,
    pub name: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub response: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Choice {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleSlot {
    pub id: String,
    pub starts_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ends_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormField {
    pub id: String,
    pub label: String,
    /// "short" or "long".
    #[serde(default = "default_short")]
    pub kind: String,
    #[serde(default)]
    pub required: bool,
}

fn default_short() -> String {
    "short".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum WidgetDefinition {
    #[serde(rename_all = "camelCase")]
    Poll {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        choices: Vec<Choice>,
        #[serde(default, deserialize_with = "null_default")]
        multiple: bool,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
        #[serde(default)]
        closes_at: Option<String>,
        /// "always" or "after_voting".
        #[serde(default, deserialize_with = "null_default")]
        results: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        voters: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Checklist {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        /// "shared" or "personal".
        #[serde(default, deserialize_with = "null_default")]
        mode: String,
        /// "author" or "anyone".
        #[serde(default, deserialize_with = "null_default")]
        adding: String,
        #[serde(default, deserialize_with = "null_default")]
        items: Vec<ChecklistItem>,
    },
    #[serde(rename_all = "camelCase")]
    Event {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        description: String,
        starts_at: String,
        #[serde(default, deserialize_with = "null_default")]
        time_zone: String,
        #[serde(default)]
        ends_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        location: String,
        #[serde(default)]
        link: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        canceled: bool,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
        #[serde(default, deserialize_with = "null_default")]
        guest_list: String,
    },
    #[serde(rename_all = "camelCase")]
    Approval {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        details: String,
        #[serde(default)]
        closes_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
    },
    #[serde(rename_all = "camelCase")]
    Schedule {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        time_zone: String,
        #[serde(default, deserialize_with = "null_default")]
        slots: Vec<ScheduleSlot>,
        #[serde(default)]
        chosen: Option<String>,
        #[serde(default)]
        closes_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
        #[serde(default, deserialize_with = "null_default")]
        voters: String,
    },
    #[serde(rename_all = "camelCase")]
    Form {
        #[serde(default, deserialize_with = "null_default")]
        title: String,
        #[serde(default, deserialize_with = "null_default")]
        fields: Vec<FormField>,
        /// "everyone" or "author".
        #[serde(default, deserialize_with = "null_default")]
        answers: String,
        #[serde(default)]
        closes_at: Option<String>,
        #[serde(default, deserialize_with = "null_default")]
        closed: bool,
    },
    /// A kind this client doesn't draw yet.
    #[serde(other)]
    Other,
}

impl WidgetDefinition {
    pub fn default_title(&self) -> &str {
        match self {
            WidgetDefinition::Poll { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Poll { .. } => "Poll",
            WidgetDefinition::Checklist { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Checklist { .. } => "List",
            WidgetDefinition::Event { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Event { .. } => "Event",
            WidgetDefinition::Approval { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Approval { .. } => "Approval",
            WidgetDefinition::Schedule { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Schedule { .. } => "Find a time",
            WidgetDefinition::Form { title, .. } if !title.is_empty() => title,
            WidgetDefinition::Form { .. } => "Questions",
            WidgetDefinition::Other => "Widget",
        }
    }

    pub fn is_closed(&self, now_ms: i64) -> bool {
        let deadline_passed = |at: &Option<String>| {
            at.as_deref()
                .and_then(parse_iso_ms)
                .is_some_and(|ms| ms <= now_ms)
        };
        match self {
            WidgetDefinition::Poll {
                closed, closes_at, ..
            } => *closed || deadline_passed(closes_at),
            WidgetDefinition::Checklist { .. } => false,
            WidgetDefinition::Event {
                canceled, closed, ..
            } => *canceled || *closed,
            WidgetDefinition::Approval {
                closed, closes_at, ..
            } => *closed || deadline_passed(closes_at),
            WidgetDefinition::Schedule {
                chosen,
                closed,
                closes_at,
                ..
            } => chosen.is_some() || *closed || deadline_passed(closes_at),
            WidgetDefinition::Form {
                closed, closes_at, ..
            } => *closed || deadline_passed(closes_at),
            WidgetDefinition::Other => false,
        }
    }

    pub fn closes_at(&self) -> Option<&str> {
        match self {
            WidgetDefinition::Poll { closes_at, .. }
            | WidgetDefinition::Approval { closes_at, .. }
            | WidgetDefinition::Schedule { closes_at, .. }
            | WidgetDefinition::Form { closes_at, .. } => closes_at.as_deref(),
            _ => None,
        }
    }

    pub fn with_closed(&self) -> Option<WidgetDefinition> {
        let mut next = self.clone();
        match &mut next {
            WidgetDefinition::Poll { closed, .. }
            | WidgetDefinition::Event { closed, .. }
            | WidgetDefinition::Approval { closed, .. }
            | WidgetDefinition::Schedule { closed, .. }
            | WidgetDefinition::Form { closed, .. } => {
                *closed = true;
                Some(next)
            }
            WidgetDefinition::Checklist { .. } | WidgetDefinition::Other => None,
        }
    }
}
