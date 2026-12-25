using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace LiveSplit.ZombiesTracker
{
    public sealed class MapInfo
    {
        public string Id, Name;
        public bool Enabled;
        public string[] Aliases;
        public MapInfo(string id, string name, bool enabled, params string[] aliases)
        { Id = id; Name = name; Enabled = enabled; Aliases = aliases.Concat(new[] { name, id }).ToArray(); }
        public override string ToString() { return Detector.GameForMap(Id)=="bo3" ? "BO3 - "+Name : Name; }
    }
    public sealed class Detection
    {
        public string Map, Reason;
        public int? Players;
        public bool NonSolo;
        public bool Success { get { return Map != null; } }
    }
    public static class Detector
    {
        public static readonly string[] Categories = { "No Gums", "Classic Gums", "Mega Gums", "Any%" };
        public static void CheckSegments(string map,int count)
        {
            if(count<1 || (count==1 && map!="bo4-classified" && map!="the-giant"))
                throw new InvalidOperationException("Add a split before the finish in Edit Splits. Only Classified and The Giant support a single timer.");
        }
        public static bool IsBo4Title(string game)
        {
            var title=Normalize(game);
            if(title.EndsWith(" zombies")) title=title.Substring(0,title.Length-8);
            return new[]{"bo4","boiv","boiiii","black ops 4","black ops iv","black ops iiii","call of duty black ops 4","call of duty black ops iv","call of duty black ops iiii"}.Contains(title);
        }
        public static bool IsBo4(string map) { return map!=null && map.StartsWith("bo4-"); }
        public static bool IsIW(string map) { return map!=null && map.StartsWith("iw-"); }
        public static string GameForMap(string map) { return IsBo4(map)?"bo4":IsIW(map)?"iw":IsBo2(map)?"bo2":"bo3"; }
        public static bool UsesIGT(string map) { return IsBo4(map)||IsIW(map)||IsBo2(map); }
        public static readonly string[] IWCategories={"Fate","FF","DC Fate","DC FF"};
        public static string Bo4Category(IEnumerable<string> texts,string manual) {
 if(!string.IsNullOrWhiteSpace(manual))return new[]{"Classics","All Elixirs"}.Contains(manual)?manual:null;
 var labels=texts.Select(Normalize).ToArray();
 bool all=labels.Any(t=>Has(t,"all elixirs"));
 bool classic=labels.Any(t=>Has(t,"classics")||Has(t,"classic elixirs")||Has(t,"classic"));
 return all&&classic?null:all?"All Elixirs":"Classics";
}
        public static string IWCategory(IEnumerable<string> texts,string manual) {
            if(!string.IsNullOrWhiteSpace(manual))return IWCategories.Contains(manual)?manual:null;
            var all=Normalize(string.Join(" ",texts)).Replace("dcff","dc ff").Replace("dcfate","dc fate");
            bool dc=Has(all,"dc")||Has(all,"directors cut")||Has(all,"director s cut");
            bool ff=Has(all,"ff")||Has(all,"fortune")||Has(all,"all cards");
            bool fate=Has(all,"fate cards only")||Has(all,"fate only");
            if(ff&&fate)return null;
            return (dc?"DC ":"")+(ff?"FF":"Fate");
        }
        public static bool IsBo2(string map) { return map != null && map.StartsWith("bo2-"); }
        public static readonly string[] Bo2Categories = { "No Bank Richtofen", "No Bank Maxis", "Bank Richtofen", "Bank Maxis" };
        public static string Bo2Category(IEnumerable<string> texts, string manual, string map) {
            if(map=="bo2-victis-super") {
                if(!string.IsNullOrEmpty(manual))return new[]{"Richtofen","Maxis"}.Contains(manual)?manual:null;
                var labels=string.Join(" ",texts);bool r=Has(labels,"richtofen"),m=Has(labels,"maxis");return r&&m?null:m?"Maxis":"Richtofen";
            }
            if(map=="bo2-origins" || map=="bo2-mob-of-the-dead") return string.IsNullOrEmpty(manual)||manual=="Standard" ? "Standard" : null;
            if(!string.IsNullOrEmpty(manual)) return Bo2Categories.Contains(manual)?manual:null;
            var values=texts.ToArray(); var all=string.Join(" ",values); bool no=Has(all,"no bank"), bank=Has(all,"bank");
            if(no && values.Any(t=>Has(Regex.Replace(Normalize(t),@"\bno bank\b",""),"bank"))) return null;
            bool richtofen=Has(all,"richtofen"),maxis=Has(all,"maxis");
            if(richtofen && maxis) return null;
            return (no?"No Bank ":"Bank ")+(maxis?"Maxis":"Richtofen");
        }
        public static string[] CategoriesForMap(string map)
        {
            if(IsBo4(map))return new[]{"Classics","All Elixirs"};
            if(IsIW(map))return map=="iw-mephistopheles-super"?new[]{"DC Fate","DC FF"}:IWCategories;
            if(map=="bo2-victis-super")return new[]{"Richtofen","Maxis"};
            if(IsBo2(map)) return map=="bo2-origins"||map=="bo2-mob-of-the-dead"?new[]{"Standard"}:Bo2Categories;
            if (map == "ascension" || map == "shangri-la") return new[]{"Any%"};
            return map == "zetsubou-no-shima" || map == "super-easter-egg" ? Categories.Where(c => c != "No Gums").ToArray() : Categories;
        }
        public static string Category(IEnumerable<string> texts, string manual)
        {
            if (!string.IsNullOrEmpty(manual)) return Categories.Contains(manual) ? manual : null;
            var found = new HashSet<string>();
            foreach (var text in texts)
            {
                if (Has(text, "no gums") || Has(text, "no gum") || Has(text, "no gobblegums") || Has(text, "no gobblegum")) found.Add("No Gums");
                if (Has(text, "classic") || Has(text, "classics")) found.Add("Classic Gums");
                if (Has(text, "mega") || Has(text, "megas")) found.Add("Mega Gums");
                if (Regex.IsMatch(text ?? "", @"\bany\s*%", RegexOptions.IgnoreCase)) found.Add("Any%");
            }
            return found.Count == 1 ? found.First() : null;
        }
        public static string RunCategory(string category, string manual, string map)
        {
            if (!string.IsNullOrWhiteSpace(manual)) return Category(new string[0], manual);
            if (string.IsNullOrWhiteSpace(category)) return CategoriesForMap(map).Contains("Mega Gums") ? "Mega Gums" : "Any%";
            var found = Category(new[]{category}, "");
            if(found != null) return found;
            if(Regex.IsMatch(Normalize(category), @"\b(mega|megas|classic|classics|gum|gums|gobblegum|gobblegums|any)\b")) return null;
            return CategoriesForMap(map).Contains("Mega Gums") ? "Mega Gums" : "Any%";
        }
        public static string MetadataCategory(string category, IDictionary<string,string> variables, string manual, string map)
        {
            if (!string.IsNullOrWhiteSpace(manual)) return Category(new string[0], manual);
            // Additional Info Category describes the objective, not a gum loadout.
            // Any% wins over a saved loadout that LiveSplit leaves selected.
            var objectives = variables.Where(v => Normalize(v.Key)=="category" || new[]{"speedrun type","run type","objective"}.Contains(Normalize(v.Key))).Select(v=>v.Value).Where(v=>!string.IsNullOrWhiteSpace(v)).ToArray();
            if(objectives.Any(v=>Regex.IsMatch(v, @"\bany\s*%", RegexOptions.IgnoreCase))) return "Any%";
            var values = variables.Where(v => Normalize(v.Key).Contains("gum") || Has(v.Key,"category"))
                .Where(v => !(Normalize(v.Key)=="category" && new[]{"ee","easter egg","easter eggs","main easter egg"}.Contains(Normalize(v.Value))))
                .Select(v => v.Value).Where(v => !string.IsNullOrWhiteSpace(v)).ToList();
            if (values.Count == 0) return RunCategory(category, manual, map);
            // Explicit unknown or conflicting gum choices remain blocked.
            if (values.Any(v => Category(new[]{v}, "") == null)) return null;
            values.Add(category);
            return Category(values, "");
        }
        public static readonly MapInfo[] Maps = {
            new MapInfo("bo2-victis-super","BO2 - Victis Super",true,"Victis Super","Victis Super EE","Richtofen Super","Maxis Super"),
            new MapInfo("bo4-ix","BO4 - IX",true,"IX"),
            new MapInfo("bo4-voyage-of-despair","BO4 - Voyage of Despair",true,"Voyage of Despair","voyage","vod"),
            new MapInfo("bo4-blood-of-the-dead","BO4 - Blood of the Dead",true,"Blood of the Dead","botd","blood"),
            new MapInfo("bo4-classified","BO4 - Classified",true,"Classified"),
            new MapInfo("bo4-dead-of-the-night","BO4 - Dead of the Night",true,"Dead of the Night","dotn"),
            new MapInfo("bo4-ancient-evil","BO4 - Ancient Evil",true,"Ancient Evil","ae"),
            new MapInfo("bo4-alpha-omega","BO4 - Alpha Omega",true,"Alpha Omega","ao"),
            new MapInfo("bo4-tag-der-toten","BO4 - Tag der Toten",true,"Tag der Toten","tag","tdt"),
            new MapInfo("iw-mephistopheles-super","IW - Mephistopheles Super",true,"Mephistopheles Super","Mephistopheles","Super EE"),
            new MapInfo("iw-spaceland","IW - Zombies in Spaceland",true,"Zombies in Spaceland","Spaceland","ZIS"),
            new MapInfo("iw-rave-in-the-redwoods","IW - Rave in the Redwoods",true,"Rave in the Redwoods","Rave","RITR"),
            new MapInfo("iw-shaolin-shuffle","IW - Shaolin Shuffle",true,"Shaolin Shuffle","Shaolin"),
            new MapInfo("iw-attack-of-the-radioactive-thing","IW - Attack of the Radioactive Thing",true,"Attack of the Radioactive Thing","AOTRT"),
            new MapInfo("iw-beast-from-beyond","IW - The Beast from Beyond",true,"The Beast from Beyond","Beast from Beyond","BFB"),
            new MapInfo("bo2-tranzit", "BO2 - TranZit", true, "TranZit"),
            new MapInfo("bo2-die-rise", "BO2 - Die Rise", true, "Die Rise"),
            new MapInfo("bo2-buried", "BO2 - Buried", true, "Buried"),
            new MapInfo("bo2-mob-of-the-dead", "BO2 - Mob of the Dead", true, "Mob of the Dead", "MOTD"),
            new MapInfo("bo2-origins", "BO2 - Origins", true, "Origins"),
            new MapInfo("super-easter-egg", "Super Easter Egg (6 maps)", true, "Super Easter Egg", "Super EE", "SuperEE"),
            new MapInfo("shadows-of-evil", "Shadows of Evil", true, "SOE"),
            new MapInfo("the-giant", "The Giant", true),
            new MapInfo("der-eisendrache", "Der Eisendrache", true, "DE"),
            new MapInfo("zetsubou-no-shima", "Zetsubou No Shima", true, "ZNS", "Zetsubou"),
            new MapInfo("gorod-krovi", "Gorod Krovi", true, "GK"),
            new MapInfo("revelations", "Revelations", true),
            new MapInfo("ascension", "Ascension", true),
            new MapInfo("shangri-la", "Shangri-La", true, "Shangri La"),
            new MapInfo("moon", "Moon", true),
            new MapInfo("origins", "Origins", true),
            new MapInfo("nacht-der-untoten", "Nacht der Untoten", false, "Nacht"),
            new MapInfo("verruckt", "Verruckt", false),
            new MapInfo("shi-no-numa", "Shi No Numa", false),
            new MapInfo("kino-der-toten", "Kino Der Toten", false, "Kino")
        };
        public static string Normalize(string s)
        {
            var b = new StringBuilder();
            foreach (char c in (s ?? "").Normalize(NormalizationForm.FormD))
                if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
                    b.Append(char.IsLetterOrDigit(c) ? char.ToLowerInvariant(c) : ' ');
            return Regex.Replace(b.ToString(), @"\s+", " ").Trim();
        }
        static bool Has(string text, string phrase) { return (" " + Normalize(text) + " ").Contains(" " + Normalize(phrase) + " "); }
        static List<MapInfo> Matches(IEnumerable<string> texts, bool shortNames, bool bo2)
        {
            return Maps.Where(m => !IsBo4(m.Id) && !IsIW(m.Id) && IsBo2(m.Id)==bo2 && m.Aliases.Any(a => (shortNames || Normalize(a).Length > 3) && texts.Any(t => Has(t, a)))).ToList();
        }
        static readonly string[] CoreIds = { "shadows-of-evil", "the-giant", "der-eisendrache", "zetsubou-no-shima", "gorod-krovi", "revelations" };
        public static string Stage(string name, bool completion)
        {
            var normalized = Normalize(name);
            foreach (var map in Maps.Where(m => CoreIds.Contains(m.Id)))
                foreach (var alias in map.Aliases.Concat(map.Id == "the-giant" ? new[]{"giant"} : map.Id == "revelations" ? new[]{"rev"} : new string[0]))
                {
                    string a = Normalize(alias);
                    if (completion ? new[]{a,a+" complete",a+" ee",a+" finish"}.Contains(normalized) : normalized == a || normalized.StartsWith(a + " ")) return map.Id;
                }
            return null;
        }
        public static string ValidateSuper(string[] names)
        {
            if (names.Length == 0) return "Super EE needs a single split file covering all six maps.";
            var stages = names.Select(n => Stage(n, false)).ToArray();
            if (stages.Any(s => s == null)) return "Prefix every Super EE split with its map, e.g. DE - Bow. End each map with Map - Complete.";
            var groups = new List<string>();
            for (int i=0;i<stages.Length;i++)
            {
                if (i==0 || stages[i]!=stages[i-1]) groups.Add(stages[i]);
                if (i==stages.Length-1 || stages[i]!=stages[i+1])
                    if (Stage(names[i],true)!=stages[i]) return "Each map block must end with a Map - Complete split.";
                if (i<stages.Length-1 && stages[i]==stages[i+1] && Stage(names[i],true)!=null)
                    return "Map completion must be the last split in its map block.";
            }
            if(groups.Count!=6 || groups.Distinct().Count()!=6 || groups.Last()!="revelations")
                return "Super EE requires all six core maps exactly once, with Revelations last.";
            return null;
        }
        static Detection Resolve(List<MapInfo> maps, string source)
        {
            if (maps.Count > 1) return new Detection { Reason = "Conflicting maps in " + source + ": " + string.Join(", ", maps.Select(m => m.ToString())) };
            if (maps.Count == 1) return maps[0].Enabled ? new Detection { Map = maps[0].Id, Reason = maps[0].ToString() + " detected from " + source }
                : new Detection { Reason = maps[0].Name + " is disabled on this tracker." };
            return null;
        }
        public static Detection Detect(string game, string category, string fileTitle, IDictionary<string, string> variables, IEnumerable<string> splits, string manualMap, IEnumerable<SplitLink> aliases = null, string manualGame = "", string liveMap = null)
        {
            var bo4Game=Normalize(game).Replace(" zombies","");
            bool namedBO4=IsBo4Title(game);
            bool bo4Title=Maps.Any(m=>IsBo4(m.Id)&&m.Aliases.Any(a=>Normalize(a)==Normalize(game)));
            bool liveBO4=IsBo4(liveMap) && Maps.Any(m=>m.Enabled && m.Id==liveMap);
            if(namedBO4||bo4Title||manualGame=="bo4"|| (liveBO4 && bo4Game=="")) {
                if((!namedBO4&&!bo4Title&&!(liveBO4&&bo4Game==""))||(!string.IsNullOrEmpty(manualGame)&&manualGame!="bo4"))return new Detection {Reason=manualGame=="bo4" && bo4Game=="" ? "Waiting for a BO4 map. Start a match or enter a BO4 map in Game Name." : "Check Edit Splits > Game Name and set the tracker Game to Automatic detection."};
                var labels=new[]{game,category,fileTitle}.Concat(variables.Where(v=>Has(v.Key,"map")).Select(v=>v.Value));
                var detected=liveBO4 ? new Detection {Map=liveMap,Reason=Maps.First(m=>m.Id==liveMap).ToString()+" detected from BO4 autosplitter"} : Resolve(Maps.Where(m=>IsBo4(m.Id)&&m.Aliases.Any(a=>labels.Any(t=>Has(t,a)))).ToList(),"LiveSplit map labels (BO4 fallback)");
                if(detected==null)return new Detection {Reason="Waiting for the BO4 autosplitter. You can also include the map in Run Category or the split filename."};
                if(!string.IsNullOrEmpty(manualMap)&&manualMap!=detected.Map)return new Detection {Reason="Selected map conflicts with detected BO4 map. Use Automatic detection."};
                var playerLabels=string.Join(" ",new[]{category,fileTitle}.Concat(variables.Where(v=>Has(v.Key,"players")).Select(v=>v.Value+" players")));
                detected.NonSolo=Regex.IsMatch(Normalize(playerLabels),@"\b[2-4] ?(?:p|player|players)\b")||Has(playerLabels,"coop")||Has(playerLabels,"co op");
                if(variables.Any(v=>Has(v.Key,"objective")&&!string.IsNullOrWhiteSpace(v.Value)&&!new[]{"ee","easter egg"}.Contains(Normalize(v.Value))))return new Detection {Reason="Only Solo BO4 Easter Egg runs supported"};
                return detected;
            }
            var iwGame=Normalize(game).Replace(" zombies","");
            bool namedIW=new[]{"iw","infinite warfare","call of duty infinite warfare"}.Contains(iwGame);
            bool iwTitle=Maps.Any(m=>IsIW(m.Id)&&m.Aliases.Any(a=>Normalize(a)==Normalize(game)));
            if(namedIW||iwTitle||manualGame=="iw") {
                if((!namedIW&&!iwTitle)||(!string.IsNullOrEmpty(manualGame)&&manualGame!="iw"))return new Detection {Reason="Conflicting or unsupported IW game"};
                var labels=new[]{game,category,fileTitle}.Concat(variables.Where(v=>Has(v.Key,"map")).Select(v=>v.Value));
                var detected=Resolve(Maps.Where(m=>IsIW(m.Id)&&m.Aliases.Any(a=>labels.Any(t=>Has(t,a)))).ToList(),"IW map labels");
                if(detected==null)return new Detection {Reason="Choose a supported IW map in Category Name or file name"};
                if(!string.IsNullOrEmpty(manualMap)&&manualMap!=detected.Map)return new Detection {Reason="Selected map conflicts with IW split file"};
                var playerLabels=string.Join(" ",new[]{category,fileTitle}.Concat(variables.Where(v=>Has(v.Key,"players")).Select(v=>v.Value+" players")));
                detected.NonSolo=Regex.IsMatch(Normalize(playerLabels),@"\b[2-4] ?(?:p|player|players)\b")||Has(playerLabels,"coop")||Has(playerLabels,"co op");
                if(variables.Any(v=>Has(v.Key,"objective")&&!string.IsNullOrWhiteSpace(v.Value)&&!new[]{"ee","easter egg"}.Contains(Normalize(v.Value))))return new Detection {Reason="Only Solo IW Easter Egg runs supported"};
                return detected;
            }
            // Overrides must never bypass the supported-game boundary.
            var supportedGames = new[] { "bo3", "boiii", "black ops 3", "black ops iii", "call of duty black ops 3", "call of duty black ops iii" };
            bool mapTitle = false;
            string gameName = Normalize(game);
            if (gameName.EndsWith(" zombies")) gameName = gameName.Substring(0, gameName.Length - 8);
            bool namedBo2 = new[]{"bo2","boii","black ops 2","black ops ii","call of duty black ops 2","call of duty black ops ii"}.Contains(gameName);
            bool namedBo3 = supportedGames.Contains(gameName);
            bool bo2MapTitle=Maps.Any(m=>m.Enabled && IsBo2(m.Id) && m.Aliases.Any(a=>Normalize(a)==Normalize(game)));
            bool bo3MapTitle=Maps.Any(m=>m.Enabled && !IsBo4(m.Id) && !IsBo2(m.Id) && !IsIW(m.Id) && m.Aliases.Any(a=>Normalize(a)==Normalize(game)));
            if(liveMap=="bo2-coop")return new Detection { NonSolo=true,Reason="T6 reports multiplayer. Only Solo runs are tracked." };
            bool scriptMap=Maps.Any(m=>m.Enabled && m.Id==liveMap && !IsBo4(m.Id) && !IsIW(m.Id));
            if(scriptMap && (gameName=="" || (bo2MapTitle && bo3MapTitle))) {
                namedBo2=IsBo2(liveMap);
                namedBo3=!namedBo2;
            }
            bool bo2 = manualGame=="bo2" || namedBo2 || (manualGame!="bo3" && bo2MapTitle && !bo3MapTitle);
            if(scriptMap && bo2!=IsBo2(liveMap))return new Detection {Reason="Autosplitter game differs from LiveSplit. Check the loaded script."};
            mapTitle=bo2?bo2MapTitle:bo3MapTitle;
            bool otherGame = new[]{"bo4","black ops iv","black ops 4"}.Any(g => Has(game,g)) || (manualGame=="bo3" && namedBo2) || (manualGame=="bo2" && (namedBo3 || (bo3MapTitle && !bo2MapTitle)));
            if (otherGame || (manualGame != "bo3" && manualGame != "bo2" && !namedBo2 && !namedBo3 && !mapTitle))
                return new Detection { Reason = "Unsupported game/map - tracking paused. Set Game Name to a supported BO3 map (for example Der Eisendrache), or Call of Duty: Black Ops III with a map label. For BO2 choose Black Ops II Zombies and include the map in Category Name." };
            foreach (var variable in variables.Where(v => new[]{"speedrun type","run type","objective"}.Contains(Normalize(v.Key))))
                if (!string.IsNullOrWhiteSpace(variable.Value) && !new[]{"easter egg","easter eggs","main easter egg","ee","super easter egg","super ee"}.Contains(Normalize(variable.Value)))
                    return new Detection { Reason = "Unsupported speedrun type - only Solo Easter Egg runs are tracked. Check Additional Info." };
            var names = splits.ToArray();
            var primary = new List<string> { game, category, fileTitle };
            foreach (var item in variables)
                if (Has(item.Key, "map") || Has(item.Key, "category")) primary.Add(item.Value);
            Detection result;
            if (!string.IsNullOrWhiteSpace(manualMap))
            {
                // Independently identify the split file so a saved override cannot relabel a new map.
                result = Detect(game, category, fileTitle, variables, names, "", aliases, manualGame, liveMap);
                if (!result.Success) return result;
                if (result.Map != manualMap)
                    return new Detection { Reason = "Unsupported game/map - tracking paused. The selected map does not match the split file. Use automatic detection or correct the map selection." };
            }
            else
            {
                bool super = !bo2 && primary.Any(t => Has(t, "Super Easter Egg") || Has(t, "Super EE") || Has(t, "SuperEE"));
                result = super ? new Detection { Map = "super-easter-egg", Reason = "BO3 - Super Easter Egg (6 maps) detected from run labels" } : Resolve(Matches(primary, true, bo2), "game/category, map variable, or split-file name");
                if(scriptMap && !super && (result==null || result.Map!="bo2-victis-super") && !(bo2 && primary.Any(t=>Has(t,"Victis Super"))))
                    result=new Detection {Map=liveMap,Reason=Maps.First(m=>m.Id==liveMap).ToString()+" detected from autosplitter"};
                if (result == null) result = Resolve(Matches(names, false, bo2), "split names");
                if (result == null && !bo2)
                {
                    // Require two separate distinctive milestones. Generic Bow, Power and Boss are never sufficient.
                    var signatures = new Dictionary<string, string[][]> {
                        { "der-eisendrache", new[] { new[] { "lightning bow", "storm bow" }, new[] { "wisps", "wisp" } } },
                        { "zetsubou-no-shima", new[] { new[] { "kt4", "kt 4" }, new[] { "masamune" } } },
                        { "gorod-krovi", new[] { new[] { "dragon egg" }, new[] { "valkyrie", "valkyries" } } },
                        { "shadows-of-evil", new[] { new[] { "apothicon sword", "apothicon swords" }, new[] { "shadowman", "shadow man" } } }
                    };
                    var candidates = signatures.Where(pair => pair.Value.All(group => group.Any(word => names.Any(n => Has(n, word)))))
                        .Select(pair => Maps.First(m => m.Id == pair.Key)).ToList();
                    result = Resolve(candidates, "distinctive milestone pair");
                }
                if (result == null) result = new Detection { Reason = "Unsupported game/map - tracking paused. Include a supported map in Edit Splits > Category Name or the .lss filename. An override cannot enable an unknown map." };
            }
            var playerText = new List<string> { category, fileTitle };
            foreach (var v in variables)
                if (Has(v.Key, "players") || Has(v.Key, "player count")) playerText.Add(v.Value + " players");
            var counts = new HashSet<int>();
            foreach (var text in playerText)
            {
                if (Has(text, "solo")) counts.Add(1);
                foreach (Match match in Regex.Matches(Normalize(text), @"\b([1-4])\s*(?:p|player|players)\b")) counts.Add(int.Parse(match.Groups[1].Value));
            }
            result.Players = counts.Count == 1 ? (int?)counts.First() : null;
            result.NonSolo = counts.Any(c => c > 1) || playerText.Any(t => Has(t, "coop") || Has(t, "co op") || Has(t, "duo") || Has(t, "cooperative"));
            if(result.Map=="super-easter-egg") { var error=ValidateSuper(ManualAliases.Resolve(aliases,"super-easter-egg",names,null)); if(error!=null) { result.Map=null; result.Reason=error; } }
            return result;
        }
    }
}
