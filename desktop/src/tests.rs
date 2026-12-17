use super::*;
use protocol::lookup;

const ID: &str = "u12345678-1234-1234-1234-123456789abc";

fn db() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    init(&mut db).unwrap();
    db
}

fn prefs_from(db: &Connection) -> Prefs {
    let json: String = db.query_row("SELECT prefs FROM library", [], |r| r.get(0)).unwrap();
    serde_json::from_str(&json).unwrap()
}

fn sample() -> Item {
    let mut dst = Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(1200, 60).write_to(&mut dst, ImageFormat::Png).unwrap();
    serde_json::from_value(json!({
        "id":ID, "title":"Quietfixture", "kind":"screen", "source":"Self",
        "rights":"Owned", "platform":"web", "description":"Synthetic",
        "tags":["check"], "frames":[{"title":"First","image":encoded(dst.get_ref()).unwrap()}]
    })).unwrap()
}

fn call(db: &Connection, name: &str, args: Value) -> Result<Value> {
    lookup(db, name, args.as_object().unwrap())
}

fn unpack(reply: &Value) -> Value {
    serde_json::from_str(reply["content"][0]["text"].as_str().unwrap()).unwrap()
}

#[test]
fn catalog_filters_and_ordered_steps() {
    let mut db = db();
    init(&mut db).unwrap();
    let loaded = load(&mut db).unwrap();
    assert_eq!(loaded["missing"].as_array().unwrap().len(), 32);
    let all = call(&db, "mob_deep_search", json!({"query":"","limit":50})).unwrap();
    assert_eq!(unpack(&all)["items"].as_array().unwrap().len(), 36);
    let hits = call(&db,"mob_deep_search",json!({"query":"onboard","kind":"flow","limit":1})).unwrap();
    assert_eq!(unpack(&hits)["more"], true);
    assert!(call(&db, "mob_deep_search", json!({"query":"x","limit":0})).is_err());
    assert!(call(&db, "mob_deep_search", json!({"query":"x","extra":true})).is_err());
    assert!(call(&db, "mob_deep_view", json!({"id":"trek","step":5})).is_err());
    let item = sample();
    seed_image(&db,"filter",item.frames[0].image.as_deref().unwrap()).unwrap();
    let second = call(&db, "mob_deep_view", json!({"id":"trek","step":2})).unwrap();
    assert_eq!(unpack(&second)["frame"], "Set your pace");
    assert_eq!(second["content"][1]["mimeType"], "image/png");
}

#[test]
fn imports_are_opt_in_and_can_be_revoked() {
    let mut db = db();
    let mut prefs = prefs_from(&db);
    prefs.order.push(ID.into());
    prefs.notes.insert(ID.into(),"Secret note".into());
    prefs.boards.push(Board{name:"Secret board".into(),ids:vec![ID.into()]});
    let item = sample();
    let original = item.frames[0].image.clone().unwrap();
    commit(&mut db,0,prefs,vec![item],vec![]).unwrap();
    let find = |c:&Connection|unpack(&call(c,"mob_deep_search",json!({"query":"quietfixture"})).unwrap());
    assert_eq!(find(&db)["items"], json!([]));
    assert!(call(&db,"mob_deep_view",json!({"id":ID})).is_err());
    let mut prefs = prefs_from(&db);
    prefs.shared.push(ID.into());
    commit(&mut db,1,prefs,vec![],vec![]).unwrap();
    assert_eq!(find(&db)["items"][0]["id"],ID);
    let view = call(&db,"mob_deep_view",json!({"id":ID})).unwrap();
    assert!(!unpack(&view).to_string().contains("Secret"));
    assert!(!call(&db,"mob_deep_boards",json!({})).unwrap().to_string().contains("Secret"));
    let png = STANDARD.decode(view["content"][1]["data"].as_str().unwrap()).unwrap();
    assert_eq!(image::load_from_memory(&png).unwrap().width(),960);
    init(&mut db).unwrap();
    assert_eq!(load(&mut db).unwrap()["library"]["imports"][0]["frames"][0]["image"],original);
    let mut prefs = prefs_from(&db);
    prefs.shared.clear();
    commit(&mut db,2,prefs,vec![],vec![]).unwrap();
    assert!(call(&db,"mob_deep_view",json!({"id":ID})).is_err());
    let mut prefs = prefs_from(&db);
    prefs.order.clear();
    prefs.notes.clear();
    prefs.boards.pop();
    commit(&mut db,3,prefs,vec![],vec![ID.into()]).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM pictures",[],|r|r.get::<_,i64>(0)).unwrap(),0);
}

#[test]
fn stale_and_corrupt_writes_roll_back() {
    let mut db = db();
    let prefs = prefs_from(&db);
    assert!(commit(&mut db,1,prefs,vec![],vec![]).is_err());
    let mut item = sample();
    let invalid = b"\x89PNG\r\n\x1a\nIEND\xaeB\x60\x82";
    item.frames[0].image = Some(format!("data:image/png;base64,{}",STANDARD.encode(invalid)));
    let mut prefs = prefs_from(&db);
    prefs.order.push(ID.into());
    assert!(commit(&mut db,0,prefs,vec![item],vec![]).is_err());
    assert_eq!(load(&mut db).unwrap()["library"]["rev"],0);
    assert_eq!(db.query_row("SELECT count(*) FROM refs",[],|r|r.get::<_,i64>(0)).unwrap(),36);
    let mut prefs = prefs_from(&db);
    prefs.shared.push("trek".into());
    assert!(commit(&mut db,0,prefs,vec![],vec![]).is_err());
    db.execute_batch("PRAGMA user_version = 2").unwrap();
    assert!(init(&mut db).is_err());
}
