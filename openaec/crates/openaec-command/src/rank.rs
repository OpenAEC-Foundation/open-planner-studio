//! Find commands by a few English words, best first. The launcher searches the commands of every app with it.
//!
//! Every word counts by how rare it is (BM25). A word in the id or the keywords weighs more than one in the description,
//! `scheduleTask` is two words, `tasks` finds `task`, and `postpone` finds `shift`. A command does not need all words.
//! The more of its id was asked for, the higher it comes.
//! The list of words that mean the same is general English only: the words of a trade are the `keywords` of an app.
//!
//! One file without dependencies: OpenAEC-Blueprint uses the same one, so an app and the launcher rank the same.

use std::collections::{HashMap, HashSet};

/// What a search looks at.
pub struct Entry<'a> {
    pub id: &'a str,
    pub description: &'a str,
    pub keywords: &'a [String],
}

/// Words that say nothing about what a command does.
const SKIP: &str = "a an and are as at be by do for from has have how i in into is it its make my of on or our some something that the their this to we what which with";

/// Words that mean the same. Each line is a group; a word can be in more than one.
const SAME: &[&str] = &[
    "add new create insert",
    "remove delete clear erase",
    "change edit update modify set adjust",
    "shift move postpone delay reschedule",
    "link connect relationship dependency",
    "unlink disconnect",
    "copy duplicate clone",
    "show display view see",
    "hide conceal",
    "find search look locate",
    "open load",
    "save store write",
    "print export pdf",
    "import read",
    "undo revert",
    "compare difference deviation deviate",
    "late behind delay overrun",
    "finish done complete end",
    "start begin",
    "progress percent status",
    "split divide interrupt interruption",
    "join merge combine union",
    "rename name title",
    "assign allocate assignment",
    "calculate compute recalculate",
    "check validate verify",
    "picture image screenshot",
    "enlarge zoom scale",
    "order sort arrange",
];

/// How much a word counts that only means the same.
const MEANS: f64 = 0.6;
/// How much more a word in the id or the keywords counts than one in the description.
const NAME: f64 = 3.0;

/// The base of a word: `tasks`, `scheduling` and `scheduled` find `task` and `schedule`.
fn stem(word: &str) -> String {
    let cut = |end: &str, new: &str| word.strip_suffix(end).filter(|base| base.len() >= 3).map(|base| format!("{base}{new}"));
    let base = cut("ies", "y").or_else(|| cut("ing", "")).or_else(|| cut("ed", "")).or_else(|| cut("es", "")).or_else(|| cut("s", ""));
    let base = base.unwrap_or_else(|| word.to_string());
    if base.len() > 3 { base.trim_end_matches('e').to_string() } else { base }
}

fn words(text: &str) -> Vec<String> {
    let mut split = String::with_capacity(text.len() + 8);
    let mut small = false;
    for c in text.chars() {
        if small && c.is_ascii_uppercase() {
            split.push(' ');
        }
        small = c.is_ascii_lowercase();
        split.push(c.to_ascii_lowercase());
    }
    split.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty() && !SKIP.split(' ').any(|s| s == *w)).map(stem).collect()
}

/// The entries that match, best first, as (index, score). A whole id is always the first. Entries that score the same keep their order.
pub fn rank(entries: &[Entry], search: &str) -> Vec<(usize, f64)> {
    let mut seen = HashSet::new();
    let asked: Vec<String> = words(search).into_iter().filter(|w| seen.insert(w.clone())).collect();
    if asked.is_empty() || entries.is_empty() {
        return Vec::new();
    }
    let read: Vec<(Vec<String>, Vec<String>)> = entries
        .iter()
        .map(|e| (words(e.id).into_iter().chain(e.keywords.iter().flat_map(|k| words(k))).collect(), words(e.description)))
        .collect();
    // In how many entries every word is.
    let mut spread: HashMap<&str, f64> = HashMap::new();
    for (name, text) in &read {
        for word in name.iter().chain(text).map(String::as_str).collect::<HashSet<_>>() {
            *spread.entry(word).or_default() += 1.0;
        }
    }
    let all = entries.len() as f64;
    let usual = (read.iter().map(|(_, text)| text.len()).sum::<usize>() as f64 / all).max(1.0);
    // Every asked word with the ones that mean the same.
    let groups: Vec<Vec<String>> = SAME.iter().map(|group| group.split(' ').map(stem).collect()).collect();
    let meant: Vec<Vec<(&str, f64)>> = asked
        .iter()
        .map(|word| {
            let same = groups.iter().filter(|g| g.contains(word)).flatten().filter(|w| *w != word).collect::<HashSet<_>>();
            std::iter::once((word.as_str(), 1.0)).chain(same.into_iter().map(|w| (w.as_str(), MEANS))).collect()
        })
        .collect();

    let count = |list: &[String], word: &str| list.iter().filter(|w| *w == word).count() as f64;
    let mut found: Vec<(usize, f64)> = read
        .iter()
        .enumerate()
        .map(|(i, (name, text))| {
            let long = 0.4 + 0.6 * text.len() as f64 / usual;
            let score = meant.iter().map(|options| {
                options.iter().fold(0.0_f64, |best, (word, weight)| {
                    let Some(n) = spread.get(word) else { return best };
                    let times = NAME * count(name, word) + count(text, word) / long;
                    let rare = (1.0 + (all - n + 0.5) / (n + 0.5)).ln();
                    best.max(weight * rare * times * 2.2 / (times + 1.2))
                })
            });
            // Up to twice the score, when the whole id was asked for: "add a task" is all of `task.add`, not of `taskType.add`.
            let own = words(entries[i].id);
            let asked_for = |w: &String| meant.iter().flatten().filter(|(m, _)| m == w).map(|(_, weight)| *weight).fold(0.0, f64::max);
            let whole = own.iter().map(asked_for).sum::<f64>() / own.len().max(1) as f64;
            (i, score.sum::<f64>() * (1.0 + whole))
        })
        .filter(|(_, score)| *score > 0.0)
        .collect();
    // Whoever knows the whole name means that one: `file.save`, not `file.saveAs`.
    let named = |i: usize| entries[i].id.eq_ignore_ascii_case(search.trim());
    found.sort_by(|a, b| named(b.0).cmp(&named(a.0)).then(b.1.total_cmp(&a.1)));
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn best(entries: &[(&str, &str, &[&str])], search: &str) -> Vec<String> {
        let keywords: Vec<Vec<String>> = entries.iter().map(|e| e.2.iter().map(|k| k.to_string()).collect()).collect();
        let list: Vec<Entry> = entries.iter().zip(&keywords).map(|(e, k)| Entry { id: e.0, description: e.1, keywords: k }).collect();
        rank(&list, search).into_iter().map(|(i, _)| entries[i].0.to_string()).collect()
    }

    const SOME: &[(&str, &str, &[&str])] = &[
        ("task.add", "Create tasks.", &[]),
        ("task.delete", "Delete tasks with everything below them.", &[]),
        ("project.move", "Shift every date of the plan.", &[]),
        ("calendar.update", "Change calendars.", &["holiday", "day off"]),
        ("layer.newLayer", "Layer…", &[]),
        ("view.zoom", "Zoom the chart.", &[]),
    ];

    #[test]
    fn finds_other_forms_and_words_that_mean_the_same() {
        assert_eq!(best(SOME, "adding a task")[0], "task.add");
        assert_eq!(best(SOME, "remove tasks")[0], "task.delete");
        assert_eq!(best(SOME, "postpone the plan")[0], "project.move");
        assert_eq!(best(SOME, "new layer")[0], "layer.newLayer");
    }

    #[test]
    fn a_whole_name_comes_first() {
        let save: &[(&str, &str, &[&str])] = &[("file.saveAs", "Save to another file.", &["save"]), ("file.save", "Write the document to disk.", &[])];
        assert_eq!(best(save, "file.save")[0], "file.save");
        assert_eq!(best(save, " File.Save ")[0], "file.save");
    }

    #[test]
    fn a_name_that_is_all_that_was_asked_goes_before_a_longer_one() {
        let tasks: &[(&str, &str, &[&str])] = &[("taskType.add", "Add a type for tasks.", &[]), ("task.add", "One or more, nested if you like.", &[])];
        assert_eq!(best(tasks, "add a task")[0], "task.add");
        assert_eq!(best(tasks, "add a task type")[0], "taskType.add");
    }

    #[test]
    fn keywords_find_a_command_and_not_every_word_has_to_match() {
        assert_eq!(best(SOME, "holidays")[0], "calendar.update");
        assert_eq!(best(SOME, "public holiday in may")[0], "calendar.update");
    }

    #[test]
    fn nothing_that_matches_is_an_empty_answer() {
        assert!(best(SOME, "zebra").is_empty());
        assert!(best(SOME, "").is_empty() && best(SOME, "the of").is_empty() && best(&[], "task").is_empty());
        // Not only ASCII.
        assert!(best(SOME, "één ß 層").is_empty());
    }
}
