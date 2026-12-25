using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Xml;
using LiveSplit.Model;
namespace LiveSplit.ZombiesTracker {
 public static class AutosplitBridge {
  static readonly Dictionary<string,string> Keys=new Dictionary<string,string> {
   {"shadows-of-evil","zm_zod"},{"der-eisendrache","zm_castle"},{"zetsubou-no-shima","zm_island"},
   {"gorod-krovi","zm_stalingrad"},{"revelations","zm_genesis"},{"origins","zm_tomb"},{"moon","zm_moon"},{"the-giant","zm_factory"}
  };
  static object Property(object o,string name) { var p=o==null?null:o.GetType().GetProperty(name,BindingFlags.Public|BindingFlags.Instance);return p==null?null:p.GetValue(o,null); }
  // Both BO4 timers expose map_name in State.Data, independently of Vars.split_names.
  static readonly Dictionary<string,string> Bo4Maps = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
   {"zm_towers","bo4-ix"}, {"zm_zodt8","bo4-voyage-of-despair"},
   {"zm_escape","bo4-blood-of-the-dead"}, {"zm_office","bo4-classified"},
   {"zm_mansion","bo4-dead-of-the-night"}, {"zm_red","bo4-ancient-evil"},
   {"zm_white","bo4-alpha-omega"}, {"zm_orange","bo4-tag-der-toten"}
  };
  public static string Bo4MapFromScript(object script) {
   var state=Property(script,"State");
   var data=Property(state,"Data") as IDictionary<string,object>;
   object raw;
   if(data==null || !data.TryGetValue("map_name",out raw) || !(raw is string))return null;
   // Match the two supplied timer layouts without relying on the ASL filename.
   if(!data.ContainsKey("round_counter") || !data.ContainsKey("hud_loaded") || !data.ContainsKey("loaded_controller")
     || !(data.ContainsKey("level_time") || data.ContainsKey("game_time")))return null;
   string map;
   return Bo4Maps.TryGetValue(((string)raw).TrimEnd((char)0).Trim(),out map)?map:null;
  }
  static readonly Dictionary<string,string> Bo2Maps=new Dictionary<string,string> {
   {"zm_transit","bo2-tranzit"},{"zm_highrise","bo2-die-rise"},{"zm_buried","bo2-buried"},
   {"zm_prison","bo2-mob-of-the-dead"},{"zm_tomb","bo2-origins"}
  };
  public static string MapFromScript(object script) {
   var vars=Property(script,"Vars") as IDictionary<string,object>;
   object raw, solo;
   string map;
   if(vars!=null && vars.ContainsKey("solo_map_splits") && vars.TryGetValue("mapName",out raw)
     && raw is string && Bo2Maps.TryGetValue((string)raw,out map))
    return vars.TryGetValue("solo",out solo) && Equals(solo,1) ? map : "bo2-coop";
   var data=Property(Property(script,"State"),"Data") as IDictionary<string,object>;
   if(data!=null && data.ContainsKey("split") && data.ContainsKey("level_time") && data.ContainsKey("round_counter")
     && data.TryGetValue("map_name",out raw) && raw is string)
    return Keys.FirstOrDefault(p=>p.Value==((string)raw).TrimEnd((char)0).Trim()).Key;
   return Bo4MapFromScript(script);
  }
  public static string ReadMap(LiveSplitState state) {
   try {
    if(state.Layout==null)return null;
    var maps=state.Layout.LayoutComponents.Where(c=>c.Component!=null && c.Component.GetType().FullName=="LiveSplit.UI.Components.ASLComponent")
      .Select(c=>MapFromScript(Property(c.Component,"Script"))).Where(m=>m!=null).Distinct().ToArray();
    return maps.Length==1?maps[0]:null;
   } catch { return null; } // Script loading or being replaced. Use the file labels.
  }
  // Read public ASL variables and a detached settings XML. Never run a script,
  // change checkboxes, rename segments, or touch LiveSplit comparisons.
  public static string[] Read(LiveSplitState state,string map,out string status) {
   status="Split names: rules fallback";
   try {
    if(state.Layout==null)return null;
    var components=state.Layout.LayoutComponents.Where(c=>c.Component!=null&&c.Component.GetType().FullName=="LiveSplit.UI.Components.ASLComponent").ToArray();
    if(components.Length!=1)return null;
    var component=components[0].Component;
    var script=Property(component,"Script");
    var vars=Property(script,"Vars") as IDictionary<string,object>;
    object dictionary;
    if(vars==null||!vars.TryGetValue("split_names",out dictionary))return null;
    var maps=dictionary as IDictionary<string,Dictionary<int,string>>;
    string key;
    if(maps==null||!Keys.TryGetValue(map,out key)||!maps.ContainsKey(key))return null;
    // Runtime data, when exposed, must agree with the labelled map.
    var data=Property(Property(script,"State"),"Data") as IDictionary<string,object>;
    object current;
    if(data!=null&&data.TryGetValue("map_name",out current)&&current is string&&((string)current).StartsWith("zm_")&&(string)current!=key){status="Autosplitter map differs; split hints ignored";return null;}
    var names=Select(maps[key],component.GetSettings(new XmlDocument()),key,state.Run.Count);
    if(names!=null&&!Compatible(map,state.Run.Select(s=>s.Name).ToArray(),names))names=null;
    if(names==null){status="Autosplitter layout differs; rules fallback";return null;}
    status="Split names: autosplitter";return names;
   }catch {status="Autosplitter unavailable; rules fallback";return null;}
  }
  public static bool Compatible(string map,string[] original,string[] hints) {
   if(original.Length!=hints.Length)return false;
   for(int i=0;i<original.Length;i++) {
    var expected=SplitAliases.Known(map,original[i]);
    var actual=SplitAliases.Known(map,hints[i]);
    if(expected!=null&&expected!=(actual??hints[i]))return false;
   }
   return true;
  }
  public static string[] Select(IDictionary<int,string> order,XmlNode settings,string map,int count) {
   if(settings==null||settings["Split"]==null||!string.Equals(settings["Split"].InnerText,"true",StringComparison.OrdinalIgnoreCase))return null;
   var values=new Dictionary<string,bool>();
   foreach(XmlNode n in settings.SelectNodes("CustomSettings/Setting")) {
    bool value;var id=n.Attributes["id"];
    if(id!=null&&bool.TryParse(n.InnerText,out value)){if(values.ContainsKey(id.Value))return null;values.Add(id.Value,value);}
   }
   bool enabled;if(!values.TryGetValue(map,out enabled)||!enabled)return null;
   // Missing values are not assumed checked: a partly loaded script is ambiguous.
   if(order.Any(k=>!values.ContainsKey(k.Value)))return null;
   var names=order.OrderBy(k=>k.Key).Where(k=>values[k.Value]).Select(k=>k.Value).ToArray();
   return names.Length==count&&count>0&&names.Distinct().Count()==count?names:null;
  }
 }
}
