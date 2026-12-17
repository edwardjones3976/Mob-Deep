use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Serialize, Deserialize};
use serde_json::{Value, json};
use std::{collections::HashSet, io::Cursor, path::PathBuf, time::Duration};

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
pub const SCHEMA: &str = include_str!("../schema.sql");
const SEED: &str = include_str!(concat!(env!("OUT_DIR"), "/catalog.json"));
const LIMIT: usize = 40 * 1024 * 1024;

#[derive(Serialize, Deserialize, Debug)]
pub struct Board { pub name: String, pub ids: Vec<String> }

#[derive(Serialize, Deserialize, Debug)]
pub struct Prefs {
    pub boards: Vec<Board>,
    pub saved: Vec<String>,
    pub notes: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub shared: Vec<String>,
    pub order: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Frame {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Item {
    pub id: String, pub title: String, pub kind: String, pub platform: String,
    pub description: String, pub source: String, pub rights: String,
    pub tags: Vec<String>, pub frames: Vec<Frame>,
}

#[derive(Deserialize)]
struct Seed { items: Vec<Item>, boards: Vec<Board> }

fn file() -> Result<PathBuf> {
    let folder = match std::env::var_os("MOB_DEEP_LIBRARY_DIR") {
        Some(value) => {
            let dir = PathBuf::from(value);
            if !dir.is_absolute() || !dir.is_dir() {
                return Err("MOB_DEEP_LIBRARY_DIR must be an existing absolute folder".into());
            }
            dir
        }
        None => dirs::data_local_dir().ok_or("No local data directory")?.join("local.mobdeep.desktop"),
    };
    Ok(folder.join("library.sqlite3"))
}

pub fn open_reader() -> Result<Connection> {
    let db = Connection::open_with_flags(file()?, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.execute_batch("PRAGMA query_only=ON;")?;
    let version: i64 = db.query_row("PRAGMA user_version", [], |r|r.get(0))?;
    if version != 1 { return Err("Open Desktop first".into()); }
    Ok(db)
}

pub fn open_writer() -> Result<Connection> {
    let path = file()?;
    std::fs::create_dir_all(path.parent().ok_or("Missing app directory")?)?;
    let mut db = Connection::open(path)?;
    init(&mut db)?;
    Ok(db)
}

pub fn init(db: &mut Connection) -> Result<()> {
    let version: i64 = db.query_row("PRAGMA user_version", [], |r|r.get(0))?;
    if version > 1 {return Err("Database is from a newer version".into())}
    db.execute_batch(SCHEMA)?;
    let tx = db.transaction()?;
    let seed: Seed = serde_json::from_str(SEED)?;
    let prefs = Prefs { boards:seed.boards, saved:vec![], notes:Default::default(), shared:vec![], order:vec![] };
    tx.execute("INSERT OR IGNORE INTO library VALUES(1,0,?1)",[serde_json::to_string(&prefs)?])?;
    for item in seed.items {
        tx.execute("INSERT OR IGNORE INTO refs(id,body,builtin) VALUES(?1,?2,1)",
            params![item.id,serde_json::to_string(&item)?])?;
    }
    tx.commit()?;
    Ok(())
}

fn encoded(bytes:&[u8]) -> Result<String> {
    let mime=match image::guess_format(bytes)? {
        ImageFormat::Jpeg=>"jpeg", ImageFormat::Png=>"png", _=>return Err("Unsupported image".into())
    };
    Ok(format!("data:image/{mime};base64,{}",STANDARD.encode(bytes)))
}

fn picture(url:&str) -> Result<(Vec<u8>,Vec<u8>)> {
    if url.len()>LIMIT {return Err("Image too large".into())}
    let (prefix, payload)=url.split_once(',').ok_or("Missing image bytes")?;
    let fmt=match prefix {
        "data:image/jpeg;base64"=>ImageFormat::Jpeg,
        "data:image/png;base64"=>ImageFormat::Png,
        _=>return Err("PNG or JPEG required".into())
    };
    let raw=STANDARD.decode(payload)?;
    let reader=|| ImageReader::with_format(Cursor::new(raw.as_slice()),fmt);
    let (w,h)=reader().into_dimensions()?;
    if w==0 || h==0 || w>1800 || h>1800 {return Err("Invalid image dimensions".into())}
    let img=reader().decode()?;
    let mut out=Cursor::new(Vec::new());
    img.thumbnail(w.min(960), h.min(960)).write_to(&mut out,ImageFormat::Png)?;
    Ok((raw,out.into_inner()))
}

fn valid(s:&str,n:usize)->bool { !s.trim().is_empty() && s.encode_utf16().count()<=n }
fn imported(id:&str)->bool {
    id.len()==37 && id.starts_with('u') && id[1..].bytes().all(|b|b.is_ascii_digit() || (b'a'..=b'f').contains(&b)||b==b'-')
}
fn insert(db:&Connection,mut item:Item)->Result<()> {
    let frames_ok = match item.kind.as_str() {
        "flow" => (2..=12).contains(&item.frames.len()),
        "screen" | "section" => item.frames.len() == 1,
        _ => false
    };
    if !frames_ok || !imported(&item.id) || !valid(&item.title,80) || !valid(&item.source,180)
        || !matches!(item.rights.as_str(),"Owned"|"Licensed"|"Public domain")
        || !matches!(item.platform.as_str(),"mobile"|"web")
        || item.description.encode_utf16().count()>800 || item.tags.len()>20
        || item.tags.iter().any(|v|!valid(v,35))
    {return Err("Invalid reference".into())}
    let mut frames=vec![];
    for frame in &mut item.frames {
        if !valid(&frame.title,100) || frame.key.is_some() {return Err("Invalid frame".into())}
        frames.push(frame.image.take().ok_or("Missing image")?);
    }
    db.execute("INSERT INTO refs(id,body) VALUES(?1,?2)",params![item.id,serde_json::to_string(&item)?])?;
    for (i,url) in frames.iter().enumerate(){
        let (raw,preview)=picture(url)?;
        db.execute("INSERT INTO pictures VALUES(?1,?2,?3,?4)",params![item.id,i+1,raw,preview])?;
    }
    Ok(())
}

fn prefs_ok(db:&Connection,p:&Prefs)->Result<()> {
    let mut query=db.prepare("SELECT id,builtin FROM refs")?;
    let mut ids=HashSet::new();
    let mut uploads=HashSet::new();
    let mut rows=query.query([])?;
    while let Some(row)=rows.next()? {
        let id:String=row.get(0)?;
        if !row.get::<_,bool>(1)? {uploads.insert(id.clone());}
        ids.insert(id);
    }
    let selection=|v:&[String]|v.iter().all(|id|ids.contains(id)) &&
        v.iter().collect::<HashSet<_>>().len()==v.len();
    let mut names=HashSet::new();
    if p.order.len()>500 || p.order.len()!=uploads.len() || !selection(&p.order)
        || !p.order.iter().all(|s|uploads.contains(s)) || !selection(&p.shared)
        || !p.shared.iter().all(|s|uploads.contains(s)) || !selection(&p.saved)
        || p.boards.len()>100 || p.boards.iter().any(|b|!valid(&b.name,48)
            || !names.insert(b.name.trim().to_lowercase()) || !selection(&b.ids))
        || p.notes.iter().any(|(k,n)|!ids.contains(k)||n.encode_utf16().count()>4000) {
        return Err("Invalid library metadata".into())
    }
    Ok(())
}

pub fn commit(db:&mut Connection,expected:i64,prefs:Prefs,upserts:Vec<Item>,removed:Vec<String>)->Result<()> {
    let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let old:String=tx.query_row("SELECT prefs FROM library WHERE singleton=1 AND rev=?1",
        [expected],|r|r.get(0)).optional()?.ok_or("The library changed. Reopen the window.")?;
    let prior:Prefs=serde_json::from_str(&old)?;
    if upserts.len()>500 || removed.len()>500 {return Err("Too many records".into())}
    let images_changed=!upserts.is_empty() || !removed.is_empty();
    for id in removed {
        if !imported(&id) || tx.execute("DELETE FROM refs WHERE builtin=0 AND id=?1",[id])? != 1 {
            return Err("Unknown import".into())
        }
    }
    for item in upserts { insert(&tx,item)?; }
    if images_changed {
        let total:usize=tx.query_row("SELECT coalesce(sum(23 + 4*((length(original)+2)/3)),0)
            FROM pictures WHERE original IS NOT NULL",[],|r|r.get(0))?;
        if total>LIMIT {return Err("Library exceeds storage limit".into())}
    }
    prefs_ok(&tx,&prefs)?;
    if images_changed || prior.shared!=prefs.shared {
        tx.execute("UPDATE refs SET shared=0 WHERE shared=1",[])?;
        for id in &prefs.shared {
            tx.execute("UPDATE refs SET shared=1 WHERE id=?1 AND builtin=0",[id])?;
        }
    }
    tx.execute("UPDATE library SET prefs=?1,rev=rev+1 WHERE singleton=1",[serde_json::to_string(&prefs)?])?;
    tx.commit()?;
    Ok(())
}

pub fn load(db:&mut Connection)->Result<Value>{
    let tx=db.transaction()?;
    let (rev,p):(i64,String)=tx.query_row("SELECT rev,prefs FROM library WHERE singleton=1",[],
        |r|Ok((r.get(0)?,r.get(1)?)))?;
    let prefs:Prefs=serde_json::from_str(&p)?;
    prefs_ok(&tx,&prefs)?;
    let mut items=vec![];
    for id in &prefs.order {
        let text:String=tx.query_row("SELECT body FROM refs WHERE id=?1 AND builtin=0",[id],|r|r.get(0))?;
        let mut item:Item=serde_json::from_str(&text)?;
        for (i,frame) in item.frames.iter_mut().enumerate() {
            let bytes:Vec<u8>=tx.query_row("SELECT original FROM pictures WHERE id=?1 AND step=?2",
                params![id,i+1],|r|r.get(0))?;
            frame.image=Some(encoded(&bytes)?);
        }
        items.push(item);
    }
    let missing = {
        let mut stmt=tx.prepare("SELECT id FROM refs WHERE builtin=1 AND json_extract(body,'$.kind')!='flow'
            AND NOT EXISTS(SELECT 1 FROM pictures WHERE pictures.id=refs.id)")?;
        let rows=stmt.query_map([],|r|r.get::<_,String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    tx.commit()?;
    Ok(json!({"library":{"version":1,"boards":prefs.boards,"notes":prefs.notes,"saved":prefs.saved,
        "imports":items,"shared":prefs.shared,"rev":rev},"missing":missing}))
}

pub fn seed_image(db:&Connection,id:&str,url:&str)->Result<()> {
    let kind: String = db.query_row("SELECT json_extract(body,'$.kind') FROM refs WHERE id=?1 AND builtin=1",
        [id],|r|r.get(0))?;
    if kind=="flow" {return Err("Expected original image".into())}
    let (_,preview)=picture(url)?;
    db.execute("INSERT OR IGNORE INTO pictures VALUES(?1,1,NULL,?2)",params![id,preview])?;
    Ok(())
}

pub mod protocol;
#[cfg(test)]
mod tests;
