# The nightly database backup image: pg_dump of the server's own major
# version, curl for the blob upload, backup.sh, and - since Phase 13 Part B -
# collector-check.sh, the BAS collector check, which a second job runs from
# this image by its own path (it needs only psql, which the base image has,
# and the backup script's URL parser). Nothing else. Built BY HAND into the
# platform's registry; no workflow builds it, so a merge to main does not
# change what either job runs. Rebuild it, from a checkout of main, whenever
# this directory changes or the PostgreSQL major does:
#
#   az acr build --registry <registry> --image db-backup:pg17 infra/db-backup
#
# The job pulls the tag at the start of every execution, so the next run -
# scheduled or by hand - uses the rebuilt image with no deployment
# (runbook.md -> "Nightly database backup" -> "After a change to the script").
#
# PG_MAJOR must equal `postgresVersion` in infra/main.bicep: a pg_dump older
# than the server refuses to run ("server version mismatch"), and the
# template names the image by that same number (`db-backup:pg${postgresVersion}`),
# so the tag, the client and the server are one value.
# tests/db-backup-script.test.ts holds the default here to the template's.
ARG PG_MAJOR=17
FROM postgres:${PG_MAJOR}-alpine

# bash: the script's own language (the image ships it for its entrypoint; the
# line is explicit so a base-image change cannot take it away silently).
# curl: the identity endpoint and the two blob requests.
# openssl: the Content-MD5 the storage service checks the upload against.
RUN apk add --no-cache bash curl openssl

COPY backup.sh /usr/local/bin/phb-db-backup
RUN chmod 0555 /usr/local/bin/phb-db-backup

# The BAS collector check (Phase 13 Part B): the same image, because the
# check is one psql query and the backup script's URL parser, which it
# sources. A second scheduled job in the template runs this path instead
# of the entrypoint; both read DATABASE-URL by reference.
COPY collector-check.sh /usr/local/bin/phb-bas-collector-check
RUN chmod 0555 /usr/local/bin/phb-bas-collector-check

# Not root. The base image's unprivileged user; /tmp is where the dump lives
# for the seconds between pg_dump and the upload.
USER postgres
WORKDIR /tmp

# The template's `command` names this same path, and nothing else: no
# argument of the job could ever carry a credential.
ENTRYPOINT ["/usr/local/bin/phb-db-backup"]
