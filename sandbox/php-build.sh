#!/bin/sh
# Adds the usual extensions to an official PHP image. With a version as $1, also puts that PHP
# under /out, to be copied beside the sandbox's default one.
set -e
apt-get update
apt-get install -y --no-install-recommends libfreetype6-dev libicu-dev libjpeg62-turbo-dev libpng-dev libpq-dev libwebp-dev libzip-dev
docker-php-ext-configure gd --with-freetype --with-jpeg --with-webp
docker-php-source extract
mkdir /usr/src/php/ext/redis
curl -fsSL -o /tmp/redis.tar.gz https://github.com/phpredis/phpredis/archive/refs/tags/6.3.0.tar.gz
echo "cb8f81df1a275599e4f8ddcfec7e1f65ed1953e6f5673649149fd680ebff4cad  /tmp/redis.tar.gz" | sha256sum -c
tar -xzf /tmp/redis.tar.gz -C /usr/src/php/ext/redis --strip-components=1
docker-php-ext-install -j"$(nproc)" bcmath exif gd intl mysqli pcntl pdo_mysql pdo_pgsql pgsql redis zip
rm -rf /usr/local/include/php /usr/local/php /usr/local/bin/phpdbg /usr/local/bin/php-cgi

[ -n "$1" ] || exit 0
home=/opt/php/$1
extensions=$(php-config --extension-dir 2>/dev/null || php -r 'echo ini_get("extension_dir");')
mkdir -p "/out$home/bin" "/out$home/etc" "/out$extensions"
cp /usr/local/bin/php "/out$home/bin/php-bin"
cp -a "$extensions/." "/out$extensions/"
cp -a /usr/local/etc/php/conf.d "/out$home/etc/"
printf '#!/bin/sh\nPHPRC=%s/etc PHP_INI_SCAN_DIR=%s/etc/conf.d exec %s/bin/php-bin "$@"\n' "$home" "$home" "$home" > "/out$home/bin/php"
chmod 755 "/out$home/bin/php"
