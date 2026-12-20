from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Kind:
    # the sentence a person reads; activity/timeline.py fills in the names in braces
    sentence: str
    # the browser may report it
    client: bool = False
    # it is part of a record's story
    timeline: bool = False
    # kept, but left out of the log unless asked for: what happens on the way to what a
    # person did (a list loading, a click from one page to the next, a look into the graph)
    quiet: bool = False


# Every type of step the log knows, the only place that lists them. The last two are not stored
# as steps: the timeline reads them from the mails and the announced events about a record.
TYPES: dict[str, Kind] = {
    "session.started": Kind("{person} hat die Plattform geöffnet", client=True),
    "screen.opened": Kind("{person} hat {screen} geöffnet", client=True),
    "nav.clicked": Kind("{person} hat weitergeklickt", client=True, quiet=True),
    "list.viewed": Kind("{person} hat {entities} angesehen{count}", quiet=True),
    "list.filtered": Kind("{person} hat {entities} gefiltert{filter}{hits}", client=True),
    "list.exported": Kind("{person} hat {entities} als Datei heruntergeladen{count}"),
    "search": Kind("{person} hat {within}nach „{q}“ gesucht{hits}"),
    "form.opened": Kind("{person} hat ein Formular geöffnet", client=True, quiet=True),
    "form.cancelled": Kind("{person} hat ein Formular wieder geschlossen", client=True, quiet=True),
    "record.viewed": Kind("{person} hat {record} angesehen"),
    "record.created": Kind("{person} hat {record} angelegt", timeline=True),
    "record.updated": Kind("{person} hat {at}{changes}", timeline=True),
    "record.deleted": Kind("{person} hat {record} gelöscht", timeline=True),
    "action.run": Kind("{person} hat {at}„{action}“ ausgeführt{given}", timeline=True),
    "file.uploaded": Kind("{person} hat die Datei „{file}“ hochgeladen", timeline=True),
    "file.opened": Kind("{person} hat die Datei „{file}“ geöffnet"),
    "note.added": Kind("{person} hat eine Notiz geschrieben: „{note}“", timeline=True),
    "graph.asked": Kind("{person} hat {asked}", quiet=True),
    "meaning.changed": Kind("{person} hat die Beschreibung von {node} geändert"),
    "request.failed": Kind("Bei {person} hat etwas nicht geklappt: {message}"),
    "wish.made": Kind("{person} hat sich etwas gewünscht"),
    "ai.asked": Kind("{person} hat die KI etwas gefragt"),
    "ai.pictured": Kind("{person} hat die KI ein Bild zeichnen lassen"),
    "web.searched": Kind("{person} hat im Internet gesucht"),
    "web.read": Kind("{person} hat eine Seite im Internet gelesen"),
    "web.image": Kind("{person} hat ein Bild aus dem Internet geholt"),
    "connector.called": Kind("{person} hat Daten mit einem anderen Programm ausgetauscht"),
    "file.read": Kind("{person} hat eine Datei auslesen lassen", timeline=True),
    "document.made": Kind("{person} hat ein PDF aus einer Word-Vorlage gemacht"),
    "mailbox.asked": Kind("{person} hat nachgesehen, ob ein Postfach verbunden ist"),
    "import.started": Kind("{person} hat angefangen, {entities} aus „{file}“ zu importieren"),
    "import.read": Kind("{person} hat „{file}“ für {entities} vom Modell lesen lassen"),
    "import.undone": Kind("{person} hat einen Import von {entities} rückgängig gemacht: {message}"),
    "job.ended": Kind("„{job}“ ist zu Ende: {message}", timeline=True),
    "publish.done": Kind("{person} hat eine neue Version veröffentlicht"),
    "settings.changed": Kind("{person} hat die Einstellungen {said} geändert"),
    "platform.upgraded": Kind("Die Plattform hat die Datenbank auf ihren neuen Stand gebracht"),
    "mail.sent": Kind("Die E-Mail „{subject}“ wurde{to} gesendet", timeline=True),
    "event.announced": Kind("Für {record} wurde „{fact}“ gemeldet", timeline=True),
}

# What a look into the knowledge graph was, by the tool that was called.
ASKED = {
    "describe": "nachgesehen, was über {node} bekannt ist",
    "neighbours": "nachgesehen, was mit {node} zusammenhängt",
    "path": "nachgesehen, wie {node} und {other} zusammenhängen",
    "impact": "nachgesehen, was sich mit {node} ändern würde",
    "map": "die Übersicht der Module angesehen",
}
# How a comparison in a filter reads, and the words a filter may hold in place of a value.
COMPARISONS = {
    "eq": "{field} {value}",
    "ne": "{field} nicht {value}",
    "lt": "{field} unter {value}",
    "lte": "{field} bis {value}",
    "gt": "{field} über {value}",
    "gte": "{field} ab {value}",
    "in": "{field} {value}",
    "contains": "{field} enthält {value}",
    "null": "{field} {value}",
}
WORDS = {
    "me": "ich selbst",
    "today": "heute",
    "now": "jetzt",
    "week_start": "Anfang der Woche",
    "month_start": "Anfang des Monats",
    "year_start": "Anfang des Jahres",
}
