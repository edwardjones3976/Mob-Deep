use mob_deep::{open_reader,protocol::{lookup,tools}};
use rusqlite::Connection;
use serde_json::{json,Value};
use std::io::{self, BufRead, Write};

#[derive(PartialEq)]
enum Phase { New, Starting, Ready }

fn error(id:&Value,code:i32,message:&str)->Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

fn handle(db:&Connection,phase:&mut Phase,req:&Value)->Option<Value>{
    let method=req["method"].as_str().unwrap_or_default();
    if req["jsonrpc"]!="2.0" || method.is_empty(){
        return Some(error(&Value::Null,-32600,"Invalid request"))
    }
    let Some(id)=req.get("id") else {
        if method=="notifications/initialized" && *phase==Phase::Starting {*phase=Phase::Ready;}
        return None
    };
    if !id.is_string() && !id.is_i64() && !id.is_u64() {return Some(error(&Value::Null,-32600,"Invalid id"))}
    let params=&req["params"];
    if !params.is_null() && !params.is_object() {return Some(error(id,-32602,"Invalid params"))}
    let result=match method {
        "initialize" if *phase==Phase::New=>{
            let Some(version)=params["protocolVersion"].as_str() else {
                return Some(error(id,-32602,"Missing protocol version"))
            };
            let supported=["2025-11-25","2025-06-18","2024-11-05"];
            let v=if supported.contains(&version){version}else{supported[0]};
            *phase=Phase::Starting;
            json!({"protocolVersion":v,"capabilities":{"tools":{}},
                "serverInfo":{"name":"Mob-Deep Desktop","version":env!("CARGO_PKG_VERSION")}})
        }
        "initialize"=>return Some(error(id,-32600,"Already initialized")),
        "ping"=>json!({}),
        _ if *phase!=Phase::Ready=>return Some(error(id,-32002,"Initialize first")),
        "tools/list"=>json!({"tools":tools()}),
        "tools/call"=>{
            let name=params["name"].as_str().unwrap_or("");
            if !matches!(name,"mob_deep_search"|"mob_deep_view"|"mob_deep_boards"){
                return Some(error(id,-32602,"Unknown tool"))
            }
            let empty=json!({});
            let Some(args)=params.get("arguments").unwrap_or(&empty).as_object() else {
                return Some(error(id,-32602,"Invalid arguments"))
            };
            lookup(db,name,args).unwrap_or_else(|_|json!({"isError":true,"content":[
                {"type":"text","text":"Invalid arguments, unavailable library or reference not shared."}]}))
        }
        _=>return Some(error(id,-32601,"Unknown method"))
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

fn main()->io::Result<()> {
    let db=open_reader().map_err(|_| io::Error::other("Open Mob-Deep Desktop once before using MCP."))?;
    serve(&db, io::stdin().lock(), io::stdout().lock())
}

fn serve(db: &Connection, input: impl BufRead, mut stdout: impl Write) -> io::Result<()> {
    let mut phase=Phase::New;
    for line in input.lines(){
        let line=line?;
        if line.trim().is_empty() {continue}
        let response=match serde_json::from_str::<Value>(&line){
            Ok(msg)=>handle(db,&mut phase,&msg),
            Err(_)=>Some(error(&Value::Null,-32700,"Invalid JSON"))
        };
        if let Some(msg)=response {writeln!(stdout,"{msg}")?;stdout.flush()?;}
    }
    Ok(())
}

#[test]
fn lifecycle() {
    let mut db=Connection::open_in_memory().unwrap();
    mob_deep::init(&mut db).unwrap();
    let mut phase=Phase::New;
    let list=json!({"jsonrpc":"2.0","id":2,"method":"tools/list"});
    assert_eq!(handle(&db,&mut phase,&list).unwrap()["error"]["code"],-32002);
    let hello=json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}});
    assert_eq!(handle(&db,&mut phase,&hello).unwrap()["result"]["protocolVersion"],"2025-11-25");
    let done=json!({"jsonrpc":"2.0","method":"notifications/initialized"});
    assert!(handle(&db,&mut phase,&done).is_none());
    assert_eq!(handle(&db,&mut phase,&list).unwrap()["result"]["tools"].as_array().unwrap().len(),3);
}


#[test]
fn json_lines_on_a_read_only_connection() {
    let mut db = Connection::open_in_memory().unwrap();
    mob_deep::init(&mut db).unwrap();
    db.execute_batch("PRAGMA query_only=ON").unwrap();
    let input = br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"mob_deep_search","arguments":{"query":"show me iOS checkout","kind":"flow"}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"mob_deep_view","arguments":{"id":"trek","step":2}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"mob_deep_boards"}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"mob_deep_view","arguments":{"id":"private"}}}
bad-json
{"jsonrpc":"2.0","id":7,"method":"ping"}
"#;
    let mut out = Vec::new();
    serve(&db, &input[..], &mut out).unwrap();
    let replies: Vec<Value> = std::str::from_utf8(&out).unwrap().lines()
        .map(|s|serde_json::from_str(s).unwrap()).collect();
    assert_eq!(replies.len(),8);
    assert_eq!(replies[1]["result"]["tools"].as_array().unwrap().len(),3);
    let body = |i:usize|serde_json::from_str::<Value>(
        replies[i]["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(body(2)["items"][0]["id"],"shop");
    assert_eq!(body(3)["frame"],"Set your pace");
    assert_eq!(body(4).as_array().unwrap().len(),2);
    assert_eq!(replies[5]["result"]["isError"],true);
    assert_eq!(replies[6]["error"]["code"],-32700);
    assert_eq!(replies[7]["id"],7);
}
