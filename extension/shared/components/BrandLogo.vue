<script setup lang="ts">
import { browser } from 'wxt/browser';
const source = browser.runtime.getURL('/icon/faster.png');
</script>

<template>
  <img :src="source" alt="Faster Connector" width="32" height="32" />
</template>
