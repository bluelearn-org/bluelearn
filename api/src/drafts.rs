use std::{collections::BTreeMap, fmt, marker::PhantomData};

use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{DateTime, Utc};
use serde::{
    Deserialize, Deserializer, Serialize,
    de::{MapAccess, Visitor, value::MapAccessDeserializer},
};
use sqlx::{Postgres, Transaction, types::Json};
use uuid::Uuid;

use crate::error::ApiError;

#[derive(Serialize, sqlx::FromRow)]
pub struct DraftSummary {
    id: Uuid,
    title: Option<String>,
    updated_at: DateTime<Utc>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Draft {
    id: Uuid,
    guide_id: Uuid,
    guide_base_id: Uuid,
    title: Option<String>,
    summary: Option<String>,
    body: Option<String>,
    status: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    details: Json<Details>,
}

/// Serde structs also accept positional arrays. In particular, `details: []`
/// would otherwise deserialize as an empty object and clear saved images.
#[derive(Serialize)]
#[serde(transparent)]
pub struct Object<T>(pub T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: Deserializer<'de>>(input: D) -> Result<Self, D::Error> {
        struct Map<T>(PhantomData<T>);

        impl<'de, T: Deserialize<'de>> Visitor<'de> for Map<T> {
            type Value = Object<T>;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a JSON object")
            }

            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                T::deserialize(MapAccessDeserializer::new(map)).map(Object)
            }
        }

        input.deserialize_map(Map(PhantomData))
    }
}

/// Omitted fields are unchanged on PATCH. Empty strings clear text; null is
/// not a command to erase a field or all of a draft's images.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftInput {
    #[serde(default, deserialize_with = "provided")]
    pub title: Option<String>,
    #[serde(default, deserialize_with = "provided")]
    pub summary: Option<String>,
    #[serde(default, deserialize_with = "provided")]
    pub body: Option<String>,
    #[serde(default, deserialize_with = "provided")]
    pub details: Option<Object<Details>>,
    #[serde(default, deserialize_with = "provided")]
    pub expected_updated_at: Option<String>,
}

fn provided<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
    input: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(input).map(Some)
}

impl DraftInput {
    pub fn validate(&self) -> Result<(), ApiError> {
        if !valid_text(self.title.as_deref(), 500)
            || !valid_text(self.summary.as_deref(), 4_000)
            || !valid_text(self.body.as_deref(), 1_000_000)
            || self
                .details
                .as_ref()
                .is_some_and(|Object(details)| !details.valid())
        {
            return Err(ApiError::InvalidDraft);
        }

        Ok(())
    }
}

fn valid_text(value: Option<&str>, limit: usize) -> bool {
    value.is_none_or(|s| !s.contains('\0') && s.chars().count() <= limit)
}

fn identifier(s: &str) -> bool {
    (1..=256).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Details {
    #[serde(
        default,
        deserialize_with = "provided",
        skip_serializing_if = "Option::is_none"
    )]
    images: Option<BTreeMap<String, String>>,
    #[serde(
        default,
        deserialize_with = "provided",
        skip_serializing_if = "Option::is_none"
    )]
    tags: Option<Vec<Object<Tag>>>,
    #[serde(
        default,
        deserialize_with = "provided",
        skip_serializing_if = "Option::is_none"
    )]
    tags_edited: Option<bool>,
    #[serde(
        default,
        deserialize_with = "provided",
        skip_serializing_if = "Option::is_none"
    )]
    placement: Option<Object<Placement>>,
    #[serde(
        default,
        deserialize_with = "provided",
        skip_serializing_if = "Option::is_none"
    )]
    summary_suggested: Option<bool>,
    #[serde(
        default,
        deserialize_with = "provided",
        skip_serializing_if = "Option::is_none"
    )]
    source: Option<Object<Source>>,
}

impl Details {
    fn valid(&self) -> bool {
        if self.tags_edited == Some(true) && self.tags.is_none() {
            return false;
        }

        let tags = self.tags.as_deref().unwrap_or_default();

        tags.len() <= 64
            && tags.iter().enumerate().all(|(i, Object(tag))| {
                identifier(&tag.slug)
                    && !tag.name.trim().is_empty()
                    && valid_text(Some(&tag.name), 256)
                    && !tags[..i].iter().any(|Object(other)| other.slug == tag.slug)
            })
            && self
                .placement
                .as_ref()
                .is_none_or(|Object(placement)| placement.valid())
            && self
                .source
                .as_ref()
                .is_none_or(|Object(source)| source.valid())
            && self.images.as_ref().is_none_or(|images| {
                images.len() <= 16 && images.iter().all(|(id, value)| valid_image(id, value))
            })
    }

    pub async fn save(self, tx: &mut Transaction<'_, Postgres>, id: Uuid) -> Result<(), ApiError> {
        sqlx::query(
            "insert into api.draft_details (revision_id, details) values ($1, $2)
             on conflict (revision_id) do update set details = excluded.details",
        )
        .bind(id)
        .bind(Json(self))
        .execute(&mut **tx)
        .await?;

        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Tag {
    slug: String,
    name: String,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase", deny_unknown_fields)]
enum Placement {
    Alone {
        suggested: bool,
    },
    Beside {
        suggested: bool,
        first: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        variant: Option<String>,
    },
    Between {
        suggested: bool,
        first: String,
        second: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        variant: Option<String>,
    },
}

impl Placement {
    fn valid(&self) -> bool {
        match self {
            Self::Alone { .. } => true,
            Self::Beside { first, variant, .. } => {
                identifier(first) && variant.as_deref().is_none_or(identifier)
            }
            Self::Between {
                first,
                second,
                variant,
                ..
            } => {
                first != second
                    && identifier(first)
                    && identifier(second)
                    && variant.as_deref().is_none_or(identifier)
            }
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Source {
    Guide {
        slug: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        local: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        variant: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        author: Option<String>,
    },
    Request {
        id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        summary: Option<String>,
    },
}

impl Source {
    fn valid(&self) -> bool {
        match self {
            Self::Guide {
                slug,
                local,
                variant,
                title,
                author,
            } => {
                identifier(slug)
                    && local.as_deref().is_none_or(|scope| scope == "1")
                    && variant.as_deref().is_none_or(identifier)
                    && valid_text(title.as_deref(), 500)
                    && valid_text(author.as_deref(), 256)
            }
            Self::Request { id, title, summary } => {
                identifier(id)
                    && valid_text(title.as_deref(), 500)
                    && valid_text(summary.as_deref(), 4_000)
            }
        }
    }
}

fn valid_image(id: &str, value: &str) -> bool {
    let Some((a, b)) = id.strip_prefix("image-").and_then(|s| s.split_once('-')) else {
        return false;
    };
    let number = |s: &str| {
        s.len() <= 10 && s.bytes().all(|b| b.is_ascii_digit()) && s.parse::<u32>().is_ok()
    };

    if !number(a) || !number(b) || value.len() > 700 * 1024 {
        return false;
    }

    let Some((media_type, data)) = value.split_once(";base64,") else {
        return false;
    };
    let Ok(bytes) = STANDARD.decode(data) else {
        return false;
    };

    match media_type {
        "data:image/png" => {
            bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
                && bytes.ends_with(b"IEND\xaeB`\x82")
        }
        "data:image/jpeg" => bytes.starts_with(b"\xff\xd8\xff") && bytes.ends_with(b"\xff\xd9"),
        "data:image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..15) == Some(b"WEBPVP8"),
        _ => false,
    }
}
