use super::{App, data};
use crate::{
    config::Config,
    error::{Result, fail, invalid},
};
use axum::{
    extract::{Query, Request},
    response::Response,
};
use futures_util::StreamExt;
use rustix::fs::{AtFlags, Mode, OFlags, linkat, open, openat, unlinkat};
use serde::Deserialize;
use serde_json::json;
use std::{
    fs::{self, File},
    io::ErrorKind,
    os::unix::fs::{DirBuilderExt, MetadataExt},
    path::Path,
    time::Duration,
};
use tokio::io::AsyncWriteExt;

const LIMIT: u64 = 100 * 1024 * 1024;
#[derive(Deserialize)]
struct Upload {
    name: String,
}

pub(super) async fn receive(app: &App, request: Request) -> Result<Response> {
    let Query(Upload { name }) =
        Query::try_from_uri(request.uri()).map_err(|_| invalid("Choose a file with a name."))?;
    if name.trim().is_empty()
        || name.len() > 240
        || matches!(name.as_str(), "." | "..")
        || name.contains(['/', '\\'])
        || name.chars().any(char::is_control)
    {
        return Err(invalid("Choose a simple filename of up to 240 bytes."));
    }
    let too_large = || fail(413, "Each file must be 100 MiB or smaller.");
    if request
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok())
        .is_some_and(|n| n > LIMIT)
    {
        return Err(too_large());
    }
    let _slot = app
        .uploads
        .try_acquire()
        .map_err(|_| fail(429, "Uploads busy. Try again shortly."))?;
    let (pending, mut file) = Pending::create(&app.workspace.config)?;
    let mut stream = request.into_body().into_data_stream();
    let mut size = 0;
    tokio::time::timeout(Duration::from_secs(600), async {
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|_| invalid("Upload interrupted."))?;
            size += bytes.len() as u64;
            if size > LIMIT {
                return Err(too_large());
            }
            file.write_all(&bytes).await?;
        }
        file.flush().await?;
        Ok(())
    })
    .await
    .map_err(|_| fail(408, "Upload timed out."))??;
    let saved = pending.publish(&name)?;
    Ok(data(json!({"v":1, "name":saved, "size":size})))
}

// Pin the directory across awaits. Publish only finished files and never replace
// an existing entry, even when two phones upload the same filename together.
struct Pending {
    dir: File,
    temp: String,
}
impl Pending {
    fn create(config: &Config) -> Result<(Self, tokio::fs::File)> {
        let policy = config.policy()?;
        let denied = || fail(403, "Uploads to ~/Uploads are not allowed.");
        let path = config.home.canonicalize()?.join("Uploads");
        if policy.terminals_disabled || policy.check_root(&path).is_err() {
            return Err(denied());
        }
        if let Err(e) = fs::DirBuilder::new().mode(0o700).create(&path)
            && e.kind() != ErrorKind::AlreadyExists
        {
            return Err(e.into());
        }
        let dir = File::from(
            open(
                &path,
                OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::empty(),
            )
            .map_err(|_| denied())?,
        );
        let meta = dir.metadata()?;
        if meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o022 != 0 {
            return Err(denied());
        }
        let temp = format!(".ormos-{}.part", uuid::Uuid::new_v4());
        let fd = openat(
            &dir,
            &temp,
            OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::CLOEXEC,
            Mode::from_raw_mode(0o600),
        )
        .map_err(std::io::Error::from)?;
        Ok((
            Self { dir, temp },
            tokio::fs::File::from_std(File::from(fd)),
        ))
    }
    fn publish(&self, name: &str) -> Result<String> {
        let stem = Path::new(name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(name);
        let mut candidate = name.to_owned();
        for n in 1..=1000 {
            match linkat(
                &self.dir,
                &self.temp,
                &self.dir,
                &candidate,
                AtFlags::empty(),
            ) {
                Ok(()) => return Ok(candidate),
                Err(rustix::io::Errno::EXIST) => {
                    candidate = format!("{stem} ({n}){}", &name[stem.len()..])
                }
                Err(e) => return Err(std::io::Error::from(e).into()),
            }
        }
        Err(fail(
            409,
            "Too many copies. Rename this file and try again.",
        ))
    }
}
impl Drop for Pending {
    fn drop(&mut self) {
        let _ = unlinkat(&self.dir, &self.temp, AtFlags::empty());
    }
}
