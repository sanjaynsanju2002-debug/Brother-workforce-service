set -eu
work=$(mktemp -d)
name=bws-stage-$$
trap 'docker rm -fv "$name" >/dev/null' EXIT
docker run -d --name "$name" --network none --tmpfs /data/db:rw,size=2048m -v "$work:/local" --entrypoint mongod mongo:8.0 --bind_ip 127.0.0.1 --unixSocketPrefix /local --wiredTigerCacheSizeGB 0.25
for i in $(seq 1 60); do [ -S "$work/mongodb-27017.sock" ] && break; sleep 1; done
docker exec "$name" chmod 766 /local/mongodb-27017.sock
python -m scripts.stage_checks "$work/mongodb-27017.sock"
